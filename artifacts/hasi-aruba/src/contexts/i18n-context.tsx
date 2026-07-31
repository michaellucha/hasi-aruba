import React, { createContext, useContext, useState, useEffect, ReactNode } from 'react';

export type Language = 'en' | 'es';

interface I18nContextValue {
  lang: Language;
  setLang: (lang: Language) => void;
  t: (key: string) => string;
}

const I18nContext = createContext<I18nContextValue | undefined>(undefined);

const translations: Record<Language, Record<string, string>> = {
  en: {
    // Header
    'nav.home': 'Home',
    'nav.services': 'Services',
    'nav.providers': 'Providers',
    'nav.howItWorks': 'How It Works',
    'nav.apply': 'Apply as Provider',
    'nav.about': 'About',
    'nav.contact': 'Contact',
    'cta.requestService': 'Request a Service',
    'cta.applyProvider': 'Apply as Provider',

    // Landing page
    'landing.hero.title': 'Request. Compare. Choose.',
    'landing.hero.subtitle': 'One request. Multiple professional quotes. You decide.',
    'landing.hero.cta': 'Get Started',
    'landing.step1.title': 'Describe Your Need',
    'landing.step1.text': 'Tell us what service you need, where, and when.',
    'landing.step2.title': 'Receive Quotes',
    'landing.step2.text': 'We connect you with qualified providers who compete for your business.',
    'landing.step3.title': 'Choose & Schedule',
    'landing.step3.text': 'Compare, select the best fit, and get started.',
    'landing.trust.title': 'Launching with Selected Providers',
    'landing.trust.text': 'We\'re starting with a curated group of verified professionals. New providers are carefully reviewed before joining.',
    'landing.reviews.title': 'Real Reviews',
    'landing.reviews.empty': 'Our first projects are underway. Reviews will appear here soon.',

    // Provider registration
    'register.title': 'Apply as Provider',
    'register.subtitle': 'Join the Hasi Aruba service marketplace',
    'register.step1.title': 'Account & Contact',
    'register.step2.title': 'Services & Pricing',
    'register.step3.title': 'Review & Submit',
    'register.field.displayName': 'Full Name or Company Name',
    'register.field.isCompany': 'This is a company or registered business',
    'register.field.legalName': 'Legal Business Name',
    'register.field.email': 'Email Address',
    'register.field.password': 'Password',
    'register.field.confirmPassword': 'Confirm Password',
    'register.field.whatsapp': 'WhatsApp Number',
    'register.field.preferredLanguage': 'Preferred Language',
    'register.field.bio': 'About You (optional)',
    'register.field.categories': 'Services You Offer',
    'register.field.areas': 'Areas You Serve',
    'register.field.minimumCallout': 'Minimum Call-Out Price',
    'register.field.minimumCallout.hint': 'The minimum amount you charge for any job visit',
    'register.field.quotesFromPhotos': 'Can you quote from photos?',
    'register.field.inspectionRequired': 'Do you require an inspection before quoting?',
    'register.photos.note': 'You can add your profile photo and work photos from your provider dashboard after registration.',
    'register.next': 'Continue',
    'register.back': 'Back',
    'register.submit': 'Submit Application',
    'register.success.title': 'Application Submitted!',
    'register.success.text': 'Your application is awaiting review. Our team will get back to you within 2–3 business days.',
    'register.success.note': 'You can log in now to update your profile and add photos while you wait.',
    'register.success.login': 'Go to My Dashboard',
    'register.error.required': 'Please fill in all required fields.',
    'register.error.emailTaken': 'This email address is already registered.',
    'register.error.passwordShort': 'Password must be at least 8 characters.',
    'register.error.passwordMismatch': 'Passwords do not match.',
    'register.error.selectCategories': 'Please select at least one service category.',
    'register.error.selectAreas': 'Please select at least one area.',
    'register.error.acceptTerms': 'Please accept the Terms & Conditions to continue.',
    'register.error.generic': 'Something went wrong. Please try again.',

    // Request form
    'request.title': 'Request a Service',
    'request.step1': 'Contact Information',
    'request.step2': 'Service Details',
    'request.step3': 'Additional Details',
    'request.step4': 'Photos & Budget',
    'request.fullName': 'Full Name',
    'request.whatsapp': 'WhatsApp Number',
    'request.email': 'Email Address',
    'request.category': 'Service Category',
    'request.subcategory': 'Subcategory (Optional)',
    'request.area': 'Service Area',
    'request.title.label': 'Brief Title',
    'request.description': 'Detailed Description',
    'request.preferredDate': 'Preferred Date',
    'request.flexibleDate': 'I\'m flexible on dates',
    'request.urgent': 'This is urgent',
    'request.hasAccess': 'I can provide access if needed',
    'request.inspectionAccepted': 'I accept an inspection visit may be needed',
    'request.budget': 'Budget (AWG, optional)',
    'request.preferredLanguage': 'Preferred Language',
    'request.step1.desc': "We'll use this to send you updates",
    'request.step2.desc': 'Help us match you with the right providers',
    'request.step3.desc': 'When do you need the work done?',
    'request.step4.desc': 'Optional details that help providers give accurate quotes',
    'request.category.placeholder': 'Select a category',
    'request.subcategory.placeholder': 'Select a subcategory',
    'request.area.placeholder': 'Select your area',
    'request.title.placeholder': 'e.g., Fix leaking kitchen faucet',
    'request.description.placeholder': 'Describe the problem in detail — size, age of item, what you have tried...',
    'request.budget.hint': 'Helps providers know if they are in your range',
    'request.photos': 'Photos (optional)',
    'request.photos.add': 'Add',
    'request.photos.hint': 'Up to 5 photos · Max 10 MB each · Photos help providers give accurate quotes',
    'request.agreeTerms': 'I agree to the',
    'request.agreeTerms.and': 'and',
    'request.terms.link': 'Terms & Conditions',
    'request.privacy.link': 'Privacy Policy',
    'request.error.generic': 'Something went wrong. Please try again.',
    'request.submit': 'Submit Request',
    'request.success.title': 'Request Submitted',
    'request.success.number': 'Your request number',
    'request.success.text': 'We\'re reviewing your request and will connect you with providers shortly.',
    'request.success.whatsapp': 'Contact us on WhatsApp',
    'request.success.trackStatus': 'Track Status',

    // Status labels
    'status.request_received': 'Request Received',
    'status.under_review': 'Under Review',
    'status.providers_contacted': 'Providers Contacted',
    'status.responses_received': 'Responses Received',
    'status.options_available': 'Options Available',
    'status.provider_selected': 'Provider Selected',
    'status.inspection_scheduled': 'Inspection Scheduled',
    'status.work_in_progress': 'Work in Progress',
    'status.completion_awaiting_confirmation': 'Completion Awaiting Confirmation',
    'status.completed': 'Completed',
    'status.issue_reported': 'Issue Reported',
    'status.cancelled': 'Cancelled',

    // Comparison page
    'comparison.title': 'Compare Your Options',
    'comparison.selectProvider': 'Choose This Provider',
    'comparison.viewProfile': 'View Profile',
    'comparison.inspectionRequired': 'Inspection Required',
    'comparison.whatsIncluded': 'What\'s Included',
    'comparison.whatsExcluded': 'What\'s Not Included',
    'comparison.warranty': 'Warranty',
    'comparison.availability': 'Earliest Availability',
    'comparison.newProvider': 'New Provider',
    'comparison.reviews': 'reviews',

    // Common
    'common.loading': 'Loading...',
    'common.error': 'Something went wrong',
    'common.retry': 'Try Again',
    'common.cancel': 'Cancel',
    'common.save': 'Save',
    'common.delete': 'Delete',
    'common.edit': 'Edit',
    'common.close': 'Close',
    'common.next': 'Next',
    'common.back': 'Back',
    'common.submit': 'Submit',
    'common.viewDetails': 'View Details',
    'common.noResults': 'No results found',

    // Provider portal
    'provider.dashboard': 'Dashboard',
    'provider.invites': 'Invites',
    'provider.responses': 'Responses',
    'provider.jobs': 'Jobs',
    'provider.invoices': 'Invoices',
    'provider.balance': 'Balance',
    'provider.statements': 'Statements',
    'provider.reviews': 'Reviews',
    'provider.profile': 'Profile',

    // Admin portal
    'admin.dashboard': 'Dashboard',
    'admin.requests': 'Requests',
    'admin.providers': 'Providers',
    'admin.jobs': 'Jobs',
    'admin.reviews': 'Reviews',
    'admin.statements': 'Statements',
    'admin.whatsapp': 'WhatsApp Queue',
    'admin.audit': 'Audit Logs',
    'admin.settings': 'Settings',
    'admin.pricing': 'Pricing',
    'admin.categories': 'Categories',
    'admin.areas': 'Areas',
    'admin.emails': 'Email Outbox',
  },
  es: {
    // Header
    'nav.home': 'Inicio',
    'nav.services': 'Servicios',
    'nav.providers': 'Proveedores',
    'nav.howItWorks': 'Cómo Funciona',
    'nav.apply': 'Aplicar como Proveedor',
    'nav.about': 'Nosotros',
    'nav.contact': 'Contacto',
    'cta.requestService': 'Solicitar Servicio',
    'cta.applyProvider': 'Aplicar como Proveedor',

    // Landing page
    'landing.hero.title': 'Solicita. Compara. Elige.',
    'landing.hero.subtitle': 'Una solicitud. Múltiples cotizaciones profesionales. Tú decides.',
    'landing.hero.cta': 'Comenzar',
    'landing.step1.title': 'Describe tu Necesidad',
    'landing.step1.text': 'Cuéntanos qué servicio necesitas, dónde y cuándo.',
    'landing.step2.title': 'Recibe Cotizaciones',
    'landing.step2.text': 'Te conectamos con proveedores calificados que compiten por tu negocio.',
    'landing.step3.title': 'Elige y Agenda',
    'landing.step3.text': 'Compara, selecciona la mejor opción y comienza.',
    'landing.trust.title': 'Lanzando con Proveedores Seleccionados',
    'landing.trust.text': 'Estamos comenzando con un grupo curado de profesionales verificados. Los nuevos proveedores son revisados cuidadosamente antes de unirse.',
    'landing.reviews.title': 'Reseñas Reales',
    'landing.reviews.empty': 'Nuestros primeros proyectos están en marcha. Las reseñas aparecerán aquí pronto.',

    // Provider registration (ES)
    'register.title': 'Aplicar como Proveedor',
    'register.subtitle': 'Únete al mercado de servicios Hasi Aruba',
    'register.step1.title': 'Cuenta y Contacto',
    'register.step2.title': 'Servicios y Precios',
    'register.step3.title': 'Revisar y Enviar',
    'register.field.displayName': 'Nombre Completo o Nombre de Empresa',
    'register.field.isCompany': 'Es una empresa o negocio registrado',
    'register.field.legalName': 'Nombre Legal del Negocio',
    'register.field.email': 'Correo Electrónico',
    'register.field.password': 'Contraseña',
    'register.field.confirmPassword': 'Confirmar Contraseña',
    'register.field.whatsapp': 'Número de WhatsApp',
    'register.field.preferredLanguage': 'Idioma Preferido',
    'register.field.bio': 'Sobre Ti (opcional)',
    'register.field.categories': 'Servicios que Ofreces',
    'register.field.areas': 'Áreas que Cubres',
    'register.field.minimumCallout': 'Precio Mínimo de Visita',
    'register.field.minimumCallout.hint': 'El monto mínimo que cobras por cualquier visita de trabajo',
    'register.field.quotesFromPhotos': '¿Puedes cotizar desde fotos?',
    'register.field.inspectionRequired': '¿Requieres una inspección antes de cotizar?',
    'register.photos.note': 'Puedes agregar tu foto de perfil y fotos de trabajo desde tu panel de proveedor después del registro.',
    'register.next': 'Continuar',
    'register.back': 'Atrás',
    'register.submit': 'Enviar Solicitud',
    'register.success.title': '¡Solicitud Enviada!',
    'register.success.text': 'Tu solicitud está en espera de revisión. Nuestro equipo te responderá en 2–3 días hábiles.',
    'register.success.note': 'Ya puedes iniciar sesión para actualizar tu perfil y agregar fotos mientras esperas.',
    'register.success.login': 'Ir a Mi Panel',
    'register.error.required': 'Por favor completa todos los campos requeridos.',
    'register.error.emailTaken': 'Este correo electrónico ya está registrado.',
    'register.error.passwordShort': 'La contraseña debe tener al menos 8 caracteres.',
    'register.error.passwordMismatch': 'Las contraseñas no coinciden.',
    'register.error.selectCategories': 'Por favor selecciona al menos una categoría de servicio.',
    'register.error.selectAreas': 'Por favor selecciona al menos un área.',
    'register.error.acceptTerms': 'Por favor acepta los Términos y Condiciones para continuar.',
    'register.error.generic': 'Algo salió mal. Por favor intenta de nuevo.',

    // Request form
    'request.title': 'Solicitar un Servicio',
    'request.step1': 'Información de Contacto',
    'request.step2': 'Detalles del Servicio',
    'request.step3': 'Detalles Adicionales',
    'request.step4': 'Fotos y Presupuesto',
    'request.fullName': 'Nombre Completo',
    'request.whatsapp': 'Número de WhatsApp',
    'request.email': 'Correo Electrónico',
    'request.category': 'Categoría de Servicio',
    'request.subcategory': 'Subcategoría (Opcional)',
    'request.area': 'Área de Servicio',
    'request.title.label': 'Título Breve',
    'request.description': 'Descripción Detallada',
    'request.preferredDate': 'Fecha Preferida',
    'request.flexibleDate': 'Soy flexible con las fechas',
    'request.urgent': 'Esto es urgente',
    'request.hasAccess': 'Puedo proporcionar acceso si es necesario',
    'request.inspectionAccepted': 'Acepto que puede ser necesaria una visita de inspección',
    'request.budget': 'Presupuesto (AWG, opcional)',
    'request.preferredLanguage': 'Idioma Preferido',
    'request.step1.desc': 'Usaremos esto para enviarte actualizaciones',
    'request.step2.desc': 'Ayúdanos a encontrar los proveedores adecuados',
    'request.step3.desc': '¿Cuándo necesitas que se realice el trabajo?',
    'request.step4.desc': 'Detalles opcionales que ayudan a los proveedores a dar cotizaciones precisas',
    'request.category.placeholder': 'Selecciona una categoría',
    'request.subcategory.placeholder': 'Selecciona una subcategoría',
    'request.area.placeholder': 'Selecciona tu área',
    'request.title.placeholder': 'Ej. Reparar el grifo de la cocina que gotea',
    'request.description.placeholder': 'Describe el problema con detalle — tamaño, antigüedad del artículo, qué has intentado...',
    'request.budget.hint': 'Ayuda a los proveedores a saber si están dentro de tu rango',
    'request.photos': 'Fotos (opcional)',
    'request.photos.add': 'Agregar',
    'request.photos.hint': 'Hasta 5 fotos · Máx. 10 MB cada una · Las fotos ayudan a los proveedores a cotizar con precisión',
    'request.agreeTerms': 'Acepto los',
    'request.agreeTerms.and': 'y la',
    'request.terms.link': 'Términos y Condiciones',
    'request.privacy.link': 'Política de Privacidad',
    'request.error.generic': 'Algo salió mal. Por favor intenta de nuevo.',
    'request.submit': 'Enviar Solicitud',
    'request.success.title': 'Solicitud Enviada',
    'request.success.number': 'Tu número de solicitud',
    'request.success.text': 'Estamos revisando tu solicitud y te conectaremos con proveedores en breve.',
    'request.success.whatsapp': 'Contáctanos en WhatsApp',
    'request.success.trackStatus': 'Seguir Estado',

    // Status labels
    'status.request_received': 'Solicitud Recibida',
    'status.under_review': 'En Revisión',
    'status.providers_contacted': 'Proveedores Contactados',
    'status.responses_received': 'Respuestas Recibidas',
    'status.options_available': 'Opciones Disponibles',
    'status.provider_selected': 'Proveedor Seleccionado',
    'status.inspection_scheduled': 'Inspección Programada',
    'status.work_in_progress': 'Trabajo en Progreso',
    'status.completion_awaiting_confirmation': 'Confirmación Pendiente',
    'status.completed': 'Completado',
    'status.issue_reported': 'Problema Reportado',
    'status.cancelled': 'Cancelado',

    // Comparison page
    'comparison.title': 'Compara tus Opciones',
    'comparison.selectProvider': 'Elegir este Proveedor',
    'comparison.viewProfile': 'Ver Perfil',
    'comparison.inspectionRequired': 'Inspección Requerida',
    'comparison.whatsIncluded': 'Qué Incluye',
    'comparison.whatsExcluded': 'Qué No Incluye',
    'comparison.warranty': 'Garantía',
    'comparison.availability': 'Disponibilidad Más Temprana',
    'comparison.newProvider': 'Nuevo Proveedor',
    'comparison.reviews': 'reseñas',

    // Common
    'common.loading': 'Cargando...',
    'common.error': 'Algo salió mal',
    'common.retry': 'Intentar de Nuevo',
    'common.cancel': 'Cancelar',
    'common.save': 'Guardar',
    'common.delete': 'Eliminar',
    'common.edit': 'Editar',
    'common.close': 'Cerrar',
    'common.next': 'Siguiente',
    'common.back': 'Atrás',
    'common.submit': 'Enviar',
    'common.viewDetails': 'Ver Detalles',
    'common.noResults': 'No se encontraron resultados',

    // Provider portal
    'provider.dashboard': 'Panel',
    'provider.invites': 'Invitaciones',
    'provider.responses': 'Respuestas',
    'provider.jobs': 'Trabajos',
    'provider.invoices': 'Facturas',
    'provider.balance': 'Balance',
    'provider.statements': 'Estados de Cuenta',
    'provider.reviews': 'Reseñas',
    'provider.profile': 'Perfil',

    // Admin portal
    'admin.dashboard': 'Panel',
    'admin.requests': 'Solicitudes',
    'admin.providers': 'Proveedores',
    'admin.jobs': 'Trabajos',
    'admin.reviews': 'Reseñas',
    'admin.statements': 'Estados de Cuenta',
    'admin.whatsapp': 'Cola de WhatsApp',
    'admin.audit': 'Registros de Auditoría',
    'admin.settings': 'Configuración',
    'admin.pricing': 'Precios',
    'admin.categories': 'Categorías',
    'admin.areas': 'Áreas',
    'admin.emails': 'Bandeja de Correo',
  },
};

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Language>(() => {
    const stored = localStorage.getItem('hasi-lang');
    return (stored === 'es' ? 'es' : 'en') as Language;
  });

  useEffect(() => {
    localStorage.setItem('hasi-lang', lang);
  }, [lang]);

  const t = (key: string): string => {
    return translations[lang][key] || key;
  };

  return (
    <I18nContext.Provider value={{ lang, setLang: setLangState, t }}>
      {children}
    </I18nContext.Provider>
  );
}

export function useI18n() {
  const context = useContext(I18nContext);
  if (!context) {
    throw new Error('useI18n must be used within I18nProvider');
  }
  return context;
}
