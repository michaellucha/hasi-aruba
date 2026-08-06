/**
 * Versioned provider platform-use agreement.
 * Bump AGREEMENT_VERSION whenever the text changes — existing acceptances
 * remain valid and reference the old version. Providers with an older version
 * will be prompted to re-accept on next dashboard visit.
 */
export const AGREEMENT_VERSION = "1.1";

export const AGREEMENT_TEXT: Record<"en" | "es", string> = {
  en: `By registering as a service provider on Hasi Aruba, I agree to the following:

1. Platform Integrity
All jobs originating from a Hasi Aruba customer introduction must be fulfilled and invoiced through the Hasi platform for the duration of that engagement.

2. No Circumvention
I will not solicit or accept direct payment from any customer introduced through Hasi Aruba for work originating from a Hasi request, nor will I encourage customers to contact me outside the platform to avoid platform fees.

3. First-Job Rule
The anti-circumvention obligation applies to the first job with each Hasi-introduced customer. Returning customers who independently contact me after a completed platform job are not subject to this restriction.

4. Enforcement
Violations may result in immediate suspension or permanent removal from the Hasi platform and may be subject to a platform bypass fee equivalent to the standard Hasi service fee on the estimated job value.

5. Fee & Billing
A platform service fee of 10% applies to the labour portion of every completed job received through Hasi Aruba. On the 27th of each calendar month, Hasi Aruba issues a statement covering all completed jobs from that calendar month. Payment of the statement total is due by bank transfer within the period stated on the invoice. Failure to pay on time may result in suspension of job referrals until the outstanding balance is settled.

I understand and accept these conditions.`,

  es: `Al registrarme como proveedor de servicios en Hasi Aruba, acepto lo siguiente:

1. Integridad de la plataforma
Todos los trabajos que surjan de una presentación de cliente a través de Hasi Aruba deben realizarse y facturarse a través de la plataforma Hasi durante toda esa relación de trabajo.

2. Sin elusión
No solicitaré ni aceptaré pagos directos de ningún cliente presentado a través de Hasi Aruba por trabajos originados en una solicitud de Hasi, ni animaré a los clientes a contactarme fuera de la plataforma para evitar las tarifas.

3. Regla del primer trabajo
La obligación contra la elusión se aplica al primer trabajo con cada cliente presentado por Hasi. Los clientes que, tras un trabajo completado en la plataforma, me contacten de forma independiente no están sujetos a esta restricción.

4. Cumplimiento
Las infracciones pueden resultar en la suspensión inmediata o eliminación permanente de la plataforma Hasi, y pueden estar sujetas a una tarifa de elusión equivalente a la tarifa de servicio estándar de Hasi sobre el valor estimado del trabajo.

5. Tarifas y facturación
Se aplica una tarifa de servicio de plataforma del 10% sobre la parte de mano de obra de cada trabajo completado recibido a través de Hasi Aruba. El día 27 de cada mes calendario, Hasi Aruba emite un estado de cuenta que cubre todos los trabajos completados de ese mes. El pago del total del estado de cuenta vence por transferencia bancaria dentro del plazo indicado en la factura. El incumplimiento del pago puede resultar en la suspensión de referencias de trabajo hasta que el saldo pendiente sea liquidado.

Comprendo y acepto estas condiciones.`,
};
