import { Award, CircleCheck, FileCheck, Mail, Phone, ShieldCheck, type LucideIcon } from 'lucide-react';
import type { VerificationBadges } from '@workspace/api-client-react';

/** The six verification marks, strongest first (the order `VerificationBadges` uses). */
export const PROVIDER_BADGES: { key: keyof VerificationBadges; icon: LucideIcon }[] = [
  { key: 'hasiPreferred', icon: Award },
  { key: 'identityVerified', icon: ShieldCheck },
  { key: 'businessRegVerified', icon: FileCheck },
  { key: 'certificationVerified', icon: CircleCheck },
  { key: 'phoneVerified', icon: Phone },
  { key: 'emailVerified', icon: Mail },
];

/** Each mark's short name and the longer line shown on hover. */
export const badgeCopy: Record<'en' | 'es', Record<keyof VerificationBadges, [string, string]>> = {
  en: {
    hasiPreferred: ['Hasi Preferred', 'Top-rated provider with excellent track record'],
    identityVerified: ['ID verified', 'Identity verified'],
    businessRegVerified: ['Registered', 'Business registration verified'],
    certificationVerified: ['Certified', 'Professional certification verified'],
    phoneVerified: ['Phone verified', 'Phone number verified'],
    emailVerified: ['Email verified', 'Email address verified'],
  },
  es: {
    hasiPreferred: ['Hasi Preferred', 'Proveedor destacado con excelente historial'],
    identityVerified: ['Identidad verificada', 'Identidad verificada'],
    businessRegVerified: ['Negocio registrado', 'Registro del negocio verificado'],
    certificationVerified: ['Certificado', 'Certificación profesional verificada'],
    phoneVerified: ['Teléfono verificado', 'Número de teléfono verificado'],
    emailVerified: ['Correo verificado', 'Dirección de correo verificada'],
  },
};
