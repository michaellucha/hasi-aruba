import { SeoPageLayout } from './_layout';

const SCHEMA = {
  '@context': 'https://schema.org',
  '@type': 'Service',
  name: 'Handyman Services in Aruba',
  description: 'Find a handyman in Aruba. Hasi Aruba connects you with local professionals for repairs, furniture assembly, odd jobs, and more.',
  provider: {
    '@type': 'Organization',
    name: 'Hasi Aruba',
    url: 'https://hasiaruba.com',
  },
  areaServed: {
    '@type': 'Place',
    name: 'Aruba',
  },
  serviceType: 'Handyman Services',
};

export default function HandymanArubaPage() {
  return (
    <SeoPageLayout
      title="Find a Handyman in Aruba | Hasi Aruba"
      description="Looking for a handyman in Aruba? Submit a request and receive responses from local professionals for odd jobs, furniture assembly, repairs, and more."
      canonical="https://hasiaruba.com/handyman-aruba"
      schema={SCHEMA}
      h1="Find a Handyman in Aruba"
      intro="Need a handyman in Aruba for a repair, small installation, or odd job around the house? Hasi Aruba connects you with local professionals who can help. Submit a request, describe what needs to be done, and receive responses from available handymen — without sharing your personal details upfront."
      commonTitle="Common handyman jobs"
      commonItems={[
        'Furniture assembly and installation',
        'Minor interior repairs (drywall, plaster, caulking)',
        'Door and window adjustments or repairs',
        'Fixture installation (shelves, curtain rods, TV mounts)',
        'Caulking and weathersealing',
        'Basic plumbing — replacing tap washers, toilet seats',
        'Gutter clearing and basic roof checks',
        'Painting touch-ups',
        'Lock and door handle replacement',
        'Odd jobs and small fix-it tasks',
      ]}
      faqs={[
        {
          q: 'What kinds of jobs can a handyman on Hasi Aruba handle?',
          a: 'Handymen on Hasi Aruba cover a wide range of small jobs: furniture assembly, minor repairs, fixture installation, basic plumbing or carpentry tasks, and general odd jobs. For larger or specialized work, you may receive responses from contractors or tradespeople with the right license.',
        },
        {
          q: 'How do I know if a handyman is qualified?',
          a: 'Providers on Hasi Aruba go through a verification process before they can receive requests. You can also review their profile, ratings, and work photos before making a decision.',
        },
        {
          q: 'How much does a handyman cost in Aruba?',
          a: 'Rates vary depending on the job, materials, and the provider. When you submit a request you can specify your budget range. Providers respond based on that range, so you see options that fit your expectations.',
        },
        {
          q: 'Can I request a handyman for the same day?',
          a: 'Some providers may be available on short notice, but availability depends on the provider and their current workload. You can mention your preferred timeframe in your request.',
        },
      ]}
      relatedLinks={[
        { href: '/maintenance-aruba', label: 'All Maintenance Services' },
        { href: '/services/plumbing', label: 'Plumbing in Aruba' },
        { href: '/electrical-services-aruba', label: 'Electrical Services' },
        { href: '/property-maintenance-aruba', label: 'Property Maintenance' },
      ]}
    />
  );
}
