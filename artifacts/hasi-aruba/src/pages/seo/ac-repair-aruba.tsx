import { SeoPageLayout } from './_layout';

const SCHEMA = {
  '@context': 'https://schema.org',
  '@type': 'Service',
  name: 'AC Repair and Service in Aruba',
  description: 'Need AC repair or service in Aruba? Hasi Aruba connects you with local air conditioning professionals.',
  provider: {
    '@type': 'Organization',
    name: 'Hasi Aruba',
    url: 'https://hasiaruba.com',
  },
  areaServed: {
    '@type': 'Place',
    name: 'Aruba',
  },
  serviceType: 'Air Conditioning Repair and Service',
};

export default function AcRepairArubaPage() {
  return (
    <SeoPageLayout
      title="AC Service and Repair in Aruba | Hasi Aruba"
      description="Need AC repair or service in Aruba? Submit a request and receive options from local air conditioning professionals."
      canonical="https://hasiaruba.com/ac-repair-aruba"
      schema={SCHEMA}
      h1="AC Repair and Service in Aruba"
      intro="A functioning air conditioner is essential in Aruba's climate. Hasi Aruba connects you with local AC technicians and service providers who can diagnose issues, carry out repairs, and perform routine maintenance. Describe the problem, set a budget range, and receive responses from available professionals."
      commonTitle="Common AC problems and services"
      commonItems={[
        'AC not cooling or cooling unevenly',
        'AC unit leaking water inside or outside',
        'Noisy or rattling air conditioner',
        'AC not switching on or losing power',
        'Routine service and filter cleaning',
        'Refrigerant top-up or leak check',
        'Thermostat replacement or calibration',
        'Outdoor unit inspection and cleaning',
        'New AC unit installation',
        'Multi-split system service and repair',
      ]}
      faqs={[
        {
          q: 'How do I find an AC technician in Aruba through Hasi Aruba?',
          a: 'Submit a request describing your AC problem, the make and model if known, and your preferred timeframe. AC technicians on Hasi Aruba will review your request and respond with a quote or an inspection proposal.',
        },
        {
          q: 'Does an AC technician need to inspect before giving a price?',
          a: 'For some issues — like refrigerant leaks or internal component failures — an on-site inspection is usually needed before a price can be confirmed. Other jobs, like a standard service or filter clean, may be quoted directly based on your description.',
        },
        {
          q: 'How often should I service my AC in Aruba?',
          a: 'Most manufacturers and technicians recommend a service every 6 to 12 months in Aruba\'s climate, depending on usage. Regular servicing helps maintain efficiency and can extend the life of the unit.',
        },
        {
          q: 'Can Hasi Aruba help with both home and commercial AC?',
          a: 'Yes. Providers on Hasi Aruba work with residential units, commercial systems, and split systems. Describe your setup in the request so providers can assess whether they have the right experience.',
        },
        {
          q: 'What if I need an inspection before a quote?',
          a: 'Some providers will offer a paid inspection, while others include a site visit as part of their quoting process. The provider\'s response will explain their approach so you can decide before committing.',
        },
      ]}
      relatedLinks={[
        { href: '/maintenance-aruba', label: 'All Maintenance Services' },
        { href: '/handyman-aruba', label: 'Handyman in Aruba' },
        { href: '/property-maintenance-aruba', label: 'Property Maintenance' },
        { href: '/vacation-rental-maintenance-aruba', label: 'Vacation Rental Maintenance' },
      ]}
    />
  );
}
