import { SeoPageLayout } from './_layout';

const SCHEMA = {
  '@context': 'https://schema.org',
  '@type': 'Service',
  name: 'Maintenance Services in Aruba',
  description: 'Hasi Aruba connects customers and property companies with local maintenance professionals in Aruba.',
  provider: {
    '@type': 'Organization',
    name: 'Hasi Aruba',
    url: 'https://hasiaruba.com',
  },
  areaServed: {
    '@type': 'Place',
    name: 'Aruba',
  },
  serviceType: 'Maintenance Services',
};

export default function MaintenanceArubaPage() {
  return (
    <SeoPageLayout
      title="Maintenance Services in Aruba | Hasi Aruba"
      description="Submit a maintenance request in Aruba and receive options from local professionals. Handyman, AC, plumbing, electrical, and more."
      canonical="https://hasiaruba.com/maintenance-aruba"
      schema={SCHEMA}
      h1="Maintenance Services in Aruba"
      intro="Hasi Aruba helps customers and property companies connect with local maintenance professionals in Aruba. Submit a request, describe your job, and receive responses from providers who are available and interested — without ever sharing your phone number: you and your provider talk through Hasi."
      commonItems={[
        'Handyman work and odd jobs',
        'Air conditioning service and repair',
        'Plumbing repairs and installations',
        'Electrical work and inspections',
        'Carpentry and woodwork',
        'Painting — interior and exterior',
        'Roofing and waterproofing',
        'Tiling and flooring',
        'Masonry and construction work',
        'Garden and landscaping',
        'Pool maintenance',
        'Cleaning services',
        'Pest control',
        'Appliance repair',
      ]}
      faqs={[
        {
          q: 'How does Hasi Aruba work for maintenance jobs?',
          a: 'You submit a request with a description of the job and your preferred budget range. Local providers on Hasi Aruba review the request and respond with a quote or a proposal for an on-site inspection. You compare responses and select the provider that fits your needs.',
        },
        {
          q: 'Do I need to share my phone number to get quotes?',
          a: 'No. Providers never see your phone number or email, also not after you choose one. You and your provider talk through Hasi, on the website or on WhatsApp.',
        },
        {
          q: 'How long does it take to receive responses?',
          a: 'Response times vary by provider and job type. Some requests receive responses within a few hours; others may take a day or two, depending on provider availability and the complexity of the job.',
        },
        {
          q: 'What areas of Aruba are covered?',
          a: 'Providers on Hasi Aruba cover all major areas of the island, including Noord, Palm Beach, Oranjestad, Santa Cruz, Savaneta, Paradera, San Nicolas, and more.',
        },
        {
          q: 'Can I use Hasi Aruba for property management?',
          a: 'Yes. Property owners and managers can submit requests and track jobs through Hasi Direct, an organized solution for companies managing multiple properties or regular maintenance schedules.',
        },
      ]}
      relatedLinks={[
        { href: '/handyman-aruba', label: 'Handyman in Aruba' },
        { href: '/ac-repair-aruba', label: 'AC Repair in Aruba' },
        { href: '/services/plumbing', label: 'Plumbing in Aruba' },
        { href: '/electrical-services-aruba', label: 'Electrical Services' },
        { href: '/property-maintenance-aruba', label: 'Property Maintenance' },
      ]}
    />
  );
}
