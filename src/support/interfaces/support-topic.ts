/** De qué trata un ticket (SPEC-55): se elige al abrirlo. */
export enum SupportTopic {
  SCREEN = 'SCREEN',
  VOICE = 'VOICE',
  APPOINTMENTS = 'APPOINTMENTS',
  CALLS = 'CALLS',
  ACCESS = 'ACCESS',
  OTHER = 'OTHER',
}

/** Como se lee en el aviso del celular. */
export const SUPPORT_TOPIC_LABEL: Record<SupportTopic, string> = {
  [SupportTopic.SCREEN]: 'Televisores y pantalla',
  [SupportTopic.VOICE]: 'Sonido y voz',
  [SupportTopic.APPOINTMENTS]: 'Citas y agenda',
  [SupportTopic.CALLS]: 'Admisión y llamado de pacientes',
  [SupportTopic.ACCESS]: 'Usuarios y acceso',
  [SupportTopic.OTHER]: 'Otro tema',
};
