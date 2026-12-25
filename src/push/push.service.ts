import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { UserRole } from '../auth/interfaces/user-role';
import { SecretsService } from '../security/secrets.service';
import type { PushDeviceDto } from './dto/push-device.dto';
import { PushKey } from './entities/push-key.entity';
import { PushSubscription } from './entities/push-subscription.entity';
import {
  areDeviceKeys,
  encryptForDevice,
  isPushEndpoint,
  newVapidKeys,
  type VapidKeys,
  vapidHeader,
} from './helpers/web-push';

/** Lo que recibe el equipo; lo pinta `public/sw.js` del Frontend. */
export interface PushNotice {
  title: string;
  body: string;
  /** Ruta de Turnetix que se abre al tocarlo. */
  url: string;
  /** Un aviso nuevo con la misma marca reemplaza al anterior. */
  tag: string;
  silent?: boolean;
}

export interface PushResult {
  sent: number;
  failed: number;
}

const KEY_ID = 1;
const TIMEOUT_MS = 10_000;
/** Con el teléfono apagado, el aviso lo espera un día. */
const TTL_SECONDS = 24 * 60 * 60;
/** Ya no existe esa suscripción: borraron la app o quitaron el permiso. */
const GONE = new Set([404, 410]);
/** Si el dominio no se sabe (se activó en `localhost`). */
const DEFAULT_SUBJECT = 'https://turnetix.invalid';
const MAX_DEVICES = 10;

/** Avisos al celular y al computador del dueño, con la página cerrada (SPEC-55). */
@Injectable()
export class PushService {
  private readonly logger = new Logger(PushService.name);
  private keys: Promise<VapidKeys> | null = null;

  constructor(
    @InjectRepository(PushKey)
    private readonly pushKeys: Repository<PushKey>,
    @InjectRepository(PushSubscription)
    private readonly devices: Repository<PushSubscription>,
    private readonly secrets: SecretsService,
  ) {}

  async status(userId: string) {
    const { publicKey } = await this.vapid();
    const devices = await this.devices.find({
      where: { userId },
      order: { createdAt: 'DESC' },
    });
    return {
      publicKey,
      devices: devices.map((d) => ({
        id: d.id,
        device: d.device,
        endpoint: d.endpoint,
        createdAt: d.createdAt.toISOString(),
        lastSentAt: d.lastSentAt?.toISOString() ?? null,
      })),
    };
  }

  /** El mismo equipo se guarda una sola vez, a nombre de quien lo activó. */
  async add(userId: string, dto: PushDeviceDto) {
    if (!isPushEndpoint(dto.endpoint) || !areDeviceKeys(dto.keys))
      throw new BadRequestException(
        'Este navegador no entregó una dirección de avisos conocida. Prueba con Chrome, Edge, Firefox o Safari.',
      );
    const known = await this.devices.existsBy({ endpoint: dto.endpoint });
    if (!known && (await this.devices.countBy({ userId })) >= MAX_DEVICES)
      throw new BadRequestException(
        `Ya hay ${MAX_DEVICES} equipos con avisos. Quita uno que ya no uses.`,
      );
    await this.devices.upsert(
      {
        userId,
        endpoint: dto.endpoint,
        p256dh: dto.keys.p256dh,
        auth: dto.keys.auth,
        device: dto.device.trim(),
        site: dto.site ?? null,
      },
      ['endpoint'],
    );
    return this.status(userId);
  }

  async remove(userId: string, id: string) {
    const { affected } = await this.devices.delete({ id, userId });
    if (!affected)
      throw new NotFoundException('Ese equipo ya no recibe avisos.');
  }

  /** A los equipos de quien lo pide: para comprobar que llega. */
  async test(userId: string): Promise<PushResult> {
    return this.send(await this.devices.findBy({ userId }), {
      title: 'Turnetix',
      body: 'Los avisos funcionan en este equipo.',
      url: '/plataforma/soporte',
      tag: 'prueba',
    });
  }

  /** A todos los superadministradores activos. Nunca lanza: el ticket ya quedó guardado. */
  async notifyOwners(notice: PushNotice): Promise<void> {
    try {
      const devices = await this.devices.find({
        where: { user: { role: UserRole.SUPER_ADMIN, isActive: true } },
      });
      if (devices.length) await this.send(devices, notice);
    } catch (error) {
      this.logger.error(
        'No se pudo avisar al dueño.',
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  private async send(
    devices: PushSubscription[],
    notice: PushNotice,
  ): Promise<PushResult> {
    if (!devices.length) return { sent: 0, failed: 0 };
    const keys = await this.vapid();
    const results = await Promise.all(
      devices.map((device) => this.sendTo(device, notice, keys)),
    );
    const sent = results.filter(Boolean).length;
    return { sent, failed: results.length - sent };
  }

  private async sendTo(
    device: PushSubscription,
    notice: PushNotice,
    keys: VapidKeys,
  ): Promise<boolean> {
    const service = new URL(device.endpoint).hostname;
    try {
      const response = await fetch(device.endpoint, {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          Authorization: vapidHeader(
            device.endpoint,
            device.site?.startsWith('https://') ? device.site : DEFAULT_SUBJECT,
            keys,
          ),
          'Content-Type': 'application/octet-stream',
          'Content-Encoding': 'aes128gcm',
          TTL: String(TTL_SECONDS),
          Urgency: notice.silent ? 'normal' : 'high',
        },
        body: new Uint8Array(encryptForDevice(JSON.stringify(notice), device)),
      });
      void response.body?.cancel().catch(() => undefined);
      if (GONE.has(response.status)) {
        await this.devices.delete({ id: device.id });
        return false;
      }
      if (!response.ok) {
        this.logger.warn(`${service} respondió ${response.status} a un aviso.`);
        return false;
      }
      await this.devices.update({ id: device.id }, { lastSentAt: new Date() });
      return true;
    } catch (error) {
      this.logger.warn(
        `No se pudo enviar un aviso a ${service}: ${error instanceof Error ? error.message : String(error)}`,
      );
      return false;
    }
  }

  // --- Las llaves ---

  /** Una sola lectura por proceso; si falla, el siguiente intento la repite. */
  private vapid(): Promise<VapidKeys> {
    this.keys ??= this.readKeys().catch((error: unknown) => {
      this.keys = null;
      throw error;
    });
    return this.keys;
  }

  private async readKeys(): Promise<VapidKeys> {
    const saved = await this.savedKeys();
    if (saved) return saved;
    const keys = newVapidKeys();
    await this.pushKeys
      .createQueryBuilder()
      .insert()
      .values({
        id: KEY_ID,
        publicKey: keys.publicKey,
        privateKeyEncrypted: this.secrets.encrypt(keys.privateKey),
      })
      .orIgnore()
      .execute();
    // Dos arranques a la vez: vale la que quedó guardada.
    return (await this.savedKeys()) ?? keys;
  }

  private async savedKeys(): Promise<VapidKeys | null> {
    const row = await this.pushKeys.findOneBy({ id: KEY_ID });
    if (!row) return null;
    const privateKey = this.secrets.decrypt(row.privateKeyEncrypted);
    if (privateKey) return { publicKey: row.publicKey, privateKey };
    // Cambió SECRETS_KEY: los equipos se activaron con una llave que ya no se puede leer.
    this.logger.warn(
      'La llave de los avisos no se pudo leer (¿cambió SECRETS_KEY?). Se crea otra: hay que volver a activar los avisos en cada equipo.',
    );
    await this.devices.createQueryBuilder().delete().execute();
    await this.pushKeys.delete({ id: KEY_ID });
    return null;
  }
}
