import { SeoPageLayout } from './_layout';

const SCHEMA = {
  '@context': 'https://schema.org',
  '@type': 'Service',
  name: 'Plumbing Services in Aruba',
  description: 'Hasi Aruba connects customers with local plumbers in Aruba for leaks, blocked drains, water heaters, and more.',
  provider: {
    '@type': 'Organization',
    name: 'Hasi Aruba',
    url: 'https://hasiaruba.com',
  },
  areaServed: { '@type': 'Place', name: 'Aruba' },
  serviceType: 'Plumbing Services',
};

export default function PlumbingArubaPage() {
  return (
    <SeoPageLayout
      title="Plumbing Services in Aruba | Hasi Aruba"
      description="Need a plumber in Aruba? Submit a request and receive responses from local plumbing professionals for leaks, blocked drains, water heaters, and more."
      canonical="https://hasiaruba.com/plumbing-aruba"
      schema={SCHEMA}
      h1="Plumbing Services in Aruba"
      intro="From a dripping tap to a blocked drain or a water heater that stopped working, plumbing issues need attention quickly. Hasi Aruba connects you with local plumbers in Aruba who can assess the problem and carry out the repair. Submit a request describing the issue and receive responses from available professionals."
      commonTitle="Common plumbing problems and services"
      commonItems={[
        'Leaking pipes, taps, and fittings',
        'Blocked or slow-draining sinks, showers, and toilets',
        'Toilet repair and replacement',
        'Tap and faucet repair or replacement',
        'Water heater repair and installation',
        'Shower head and valve replacement',
        'Water pressure issues',
        'Burst pipe repair',
        'Drain cleaning and unblocking',
        'New pipe installation and repiping',
        'Water meter and shut-off valve issues',
        'Bathroom and kitchen plumbing installations',
      ]}
      faqs={[
        {
          q: 'How do I find a plumber in Aruba through Hasi Aruba?',
          a: 'Submit a request describing the plumbing problem — where it is, what you\'ve noticed, and any relevant details. Plumbers on Hasi Aruba review open requests and respond with a quote or a proposal to visit the site.',
        },
        {
          q: 'Can I get a quote without an on-site visit?',
          a: 'Some plumbing jobs can be quoted based on a description and photos. Others — like pipe leaks inside walls or drainage issues — typically need a site visit to assess properly. The provider\'s response will explain which approach they\'ll take.',
        },
        {
          q: 'What should I do about a leak while I wait for a response?',
          a: 'If you have a significant leak, turn off the water supply at the main valve to limit damage while you arrange for a professional. Note the location of the shut-off valve before a problem occurs.',
        },
        {
          q: 'Do plumbers on Hasi Aruba handle new installations as well as repairs?',
          a: 'Yes. Providers on Hasi Aruba include plumbers who carry out both repairs and new installations — such as fitting a water heater, a new shower, or bathroom plumbing for a renovation.',
        },
        {
          q: 'Are plumbers on Hasi Aruba licensed?',
          a: 'Providers go through a verification process before joining Hasi Aruba. You can review provider profiles and ratings before making your decision.',
        },
      ]}
      relatedLinks={[
        { href: '/maintenance-aruba', label: 'All Maintenance Services' },
        { href: '/handyman-aruba', label: 'Handyman in Aruba' },
        { href: '/electrical-services-aruba', label: 'Electrical Services' },
        { href: '/property-maintenance-aruba', label: 'Property Maintenance' },
      ]}
    />
  );
}
