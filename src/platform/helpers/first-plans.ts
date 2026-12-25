import type { Plan } from '../entities/plan.entity';

/**
 * Los dos planes de partida (SPEC-56), con lo que fijó el dueño el 2026-12-24.
 * Solo se usan si la tabla está vacía: desde ahí mandan los del panel.
 */
export const FIRST_PLANS: Partial<Plan>[] = [
  {
    name: 'Esencial',
    description:
      'Para IPS y centros que registran a los pacientes a mano o cargan la agenda desde un archivo.',
    integration: false,
    monthlyPrice: 400_000,
    extraScreenPrice: 50_000,
    maxScreens: 3,
    extraSitePrice: 200_000,
    setupPrice: 500_000,
    siteSetupPrice: 250_000,
    adsPrice: 60_000,
    minimumMonthlyPrice: 300_000,
    features: [
      'Un televisor incluido, con llamado por nombre y voz',
      'Agenda a mano o cargada desde un archivo de Excel',
      'Admisiones, ventanillas y consultorios sin límite',
      'Usuarios y médicos sin límite',
      'Reportes, historial y estadísticas',
      'Soporte técnico por chat',
    ],
    position: 0,
  },
  {
    name: 'Integrado',
    description:
      'Para hospitales e IPS que ya usan un sistema como Salud Plus: la agenda entra sola.',
    integration: true,
    monthlyPrice: 600_000,
    extraScreenPrice: 50_000,
    maxScreens: 4,
    extraSitePrice: 300_000,
    setupPrice: 2_500_000,
    siteSetupPrice: 500_000,
    adsPrice: 0,
    minimumMonthlyPrice: 500_000,
    features: [
      'Todo lo del plan Esencial',
      'La agenda entra sola desde el sistema de la institución',
      'Hasta 4 televisores por sede',
      'Publicidad con imágenes y videos en los televisores, incluida',
      'Seguimiento de la conexión con el sistema',
      'Soporte técnico por chat',
    ],
    position: 1,
  },
];
