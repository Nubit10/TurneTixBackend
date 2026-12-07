/**
 * Con qué valores nacen los ajustes de un negocio. UNA SOLA FUENTE DE VERDAD,
 * como `CONFIGURACION_INICIAL` del monolito: el volumen llegó a valer 1 en el
 * código y 0.8 en la base, y el televisor sonaba distinto de lo que mostraba
 * la administración.
 */
export const INITIAL_SETTINGS = {
  soundEnabled: true,
  volume: 1,
  appointmentMinutes: 15,
  morningStart: '07:00',
  morningEnd: '12:00',
  afternoonStart: '13:00',
  afternoonEnd: '17:00',
  /** Topes del cierre automático (`TOPE_DE_CIERRE` del monolito). */
  morningCutoff: '12:35',
  afternoonCutoff: '19:00',
  closeGraceMinutes: 30,
} as const;

export const MAX_CLOSE_GRACE_MINUTES = 120;

/** El mensaje del pie con el nombre del negocio (el del monolito nombraba al hospital). */
export const initialFooterMessage = (businessName: string) =>
  `Bienvenido a ${businessName}. Por favor espere a ser llamado.`;

/** La fila con la que nace un negocio. */
export const initialSettingsRow = (
  businessId: string,
  businessName: string,
) => ({
  businessId,
  ...INITIAL_SETTINGS,
  footerMessage: initialFooterMessage(businessName),
  closeRulesUpdatedBy: null,
  closeRulesUpdatedAt: null,
  sectionNames: {},
  version: 1,
});
