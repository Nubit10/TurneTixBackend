/**
 * Por dónde entra el paciente de un servicio (monolito: `ModoFila`).
 * - SHARED: una sola fila de ventanilla (COMPARTIDA).
 * - BY_PROFESSIONAL: cada profesional llama a los suyos (POR_PROFESIONAL).
 */
export enum QueueMode {
  SHARED = 'SHARED',
  BY_PROFESSIONAL = 'BY_PROFESSIONAL',
}
