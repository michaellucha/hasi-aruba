import { Link } from 'wouter';
import { SeoPageLayout } from './_layout';
import { Button } from '@/components/ui/button';
import { ArrowRight, Building2 } from 'lucide-react';

const SCHEMA = {
  '@context': 'https://schema.org',
  '@type': 'Service',
  name: 'Property Maintenance in Aruba',
  description: 'Hasi Aruba connects property owners and managers with maintenance professionals in Aruba. Handyman, AC, plumbing, electrical, and more.',
  provider: {
    '@type': 'Organization',
    name: 'Hasi Aruba',
    url: 'https://hasiaruba.com',
  },
  areaServed: { '@type': 'Place', name: 'Aruba' },
  serviceType: 'Property Maintenance Services',
};

const HasiDirectExtra = () => (
  <section className="py-14 sm:py-20">
    <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-4xl">
      <div
        className="rounded-2xl p-8 sm:p-10 flex flex-col sm:flex-row gap-6 items-start"
        style={{ background: 'linear-gradient(135deg, #062B4F 0%, #084C74 100%)', color: 'white' }}
      >
        <div className="w-14 h-14 rounded-2xl flex items-center justify-center flex-shrink-0" style={{ background: 'rgba(255,255,255,0.12)' }}>
          <Building2 className="h-7 w-7 text-white" />
        </div>
        <div className="flex-1">
          <h2 className="font-display text-2xl font-bold mb-2 text-white">Hasi Direct — for property companies</h2>
          <p className="text-sm leading-relaxed mb-5" style={{ color: '#A8C4D4' }}>
            If you manage multiple properties or run a regular maintenance schedule, Hasi Direct offers an organized
            solution. Assignments are tracked centrally, invoices are logged per job, and providers are coordinated
            through a single platform. Contact Hasi Aruba to learn how Hasi Direct can work for your company.
          </p>
          <Link href="/hasi-direct">
            <Button size="sm" className="gap-2 font-semibold" style={{ background: '#10A6A6' }}>
              Learn about Hasi Direct
              <ArrowRight className="h-4 w-4" />
            </Button>
          </Link>
        </div>
      </div>
    </div>
  </section>
);

export default function PropertyMaintenanceArubaPage() {
  return (
    <SeoPageLayout
      title="Property Maintenance in Aruba | Hasi Aruba"
      description="Hasi Aruba connects property owners and managers with maintenance professionals. Handyman, AC, plumbing, electrical, cleaning, and more."
      canonical="https://hasiaruba.com/property-maintenance-aruba"
      schema={SCHEMA}
      h1="Property Maintenance in Aruba"
      intro="Managing a property in Aruba — whether it's a home, rental unit, or commercial space — involves ongoing maintenance. Hasi Aruba connects property owners and managers with local professionals for a wide range of maintenance work. Submit a request, compare responses, and select the right provider for each job."
      commonTitle="Property maintenance services covered"
      commonItems={[
        'Handyman and general repairs',
        'Air conditioning service and repair',
        'Plumbing repairs and installations',
        'Electrical work and safety checks',
        'Painting — interior and exterior',
        'Carpentry, doors, and windows',
        'Roofing and waterproofing',
        'Tiling and floor repairs',
        'Pool maintenance and cleaning',
        'Garden and landscaping',
        'Cleaning services',
        'Pest control',
        'Appliance repair',
        'Pressure washing and exterior cleaning',
      ]}
      extra={<HasiDirectExtra />}
      faqs={[
        {
          q: 'Can property managers use Hasi Aruba for multiple properties?',
          a: 'Yes. You can submit requests for different properties through the same account. For companies managing many properties or requiring organized tracking, Hasi Direct provides a more structured solution with centralized assignment and invoice management.',
        },
        {
          q: 'How does Hasi Aruba handle ongoing maintenance needs?',
          a: 'You can submit a new request each time a maintenance job comes up. For regular maintenance schedules or multiple jobs per property, Hasi Direct offers an organized alternative with structured assignments and provider coordination.',
        },
        {
          q: 'Do providers on Hasi Aruba work with commercial properties?',
          a: 'Many providers on the platform work with both residential and commercial properties. When submitting a request, describe the property type and the scope of work so providers can assess whether they\'re the right fit.',
        },
        {
          q: 'How are invoices and payments handled?',
          a: 'Payment arrangements are between you and the selected provider. Hasi Aruba tracks invoicing and payments through the platform so you have a clear record. For Hasi Direct clients, invoice tracking is centralized per assignment.',
        },
        {
          q: 'What areas of Aruba are covered?',
          a: 'Providers cover all major areas of the island including Palm Beach, Noord, Oranjestad, Santa Cruz, Savaneta, Paradera, San Nicolas, and surrounding areas.',
        },
      ]}
      relatedLinks={[
        { href: '/maintenance-aruba', label: 'All Maintenance Services' },
        { href: '/vacation-rental-maintenance-aruba', label: 'Vacation Rental Maintenance' },
        { href: '/hasi-direct', label: 'Hasi Direct' },
        { href: '/ac-repair-aruba', label: 'AC Repair' },
        { href: '/services/plumbing', label: 'Plumbing Services' },
      ]}
    />
  );
}
