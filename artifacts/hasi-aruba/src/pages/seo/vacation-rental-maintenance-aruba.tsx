import { Link } from 'wouter';
import { SeoPageLayout } from './_layout';
import { Button } from '@/components/ui/button';
import { ArrowRight, CalendarCheck } from 'lucide-react';

const SCHEMA = {
  '@context': 'https://schema.org',
  '@type': 'Service',
  name: 'Vacation Rental Maintenance in Aruba',
  description: 'Hasi Aruba and Hasi Direct help vacation rental managers coordinate maintenance between guest stays in Aruba.',
  provider: {
    '@type': 'Organization',
    name: 'Hasi Aruba',
    url: 'https://hasiaruba.com',
  },
  areaServed: { '@type': 'Place', name: 'Aruba' },
  serviceType: 'Vacation Rental Maintenance',
};

const RentalExtra = () => (
  <section className="py-14 sm:py-20">
    <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-4xl">
      <div
        className="rounded-2xl p-8 sm:p-10 flex flex-col sm:flex-row gap-6 items-start"
        style={{ background: 'linear-gradient(135deg, #062B4F 0%, #084C74 100%)', color: 'white' }}
      >
        <div className="w-14 h-14 rounded-2xl flex items-center justify-center flex-shrink-0" style={{ background: 'rgba(255,255,255,0.12)' }}>
          <CalendarCheck className="h-7 w-7 text-white" />
        </div>
        <div className="flex-1">
          <h2 className="font-display text-2xl font-bold mb-2 text-white">Hasi Direct — organized maintenance for rental managers</h2>
          <p className="text-sm leading-relaxed mb-5" style={{ color: '#A8C4D4' }}>
            Hasi Direct is designed for property managers and rental companies that need a structured way to coordinate
            maintenance. Track assignments per unit, log invoices, and manage providers through one organized platform.
            Contact Hasi Aruba to set up your company account.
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

export default function VacationRentalMaintenanceArubaPage() {
  return (
    <SeoPageLayout
      title="Vacation Rental Maintenance in Aruba | Hasi Direct"
      description="Hasi Aruba helps vacation rental managers coordinate maintenance between guest stays in Aruba — AC, plumbing, appliance repair, and more."
      canonical="https://hasiaruba.com/vacation-rental-maintenance-aruba"
      schema={SCHEMA}
      h1="Vacation Rental Maintenance in Aruba"
      intro="Keeping a vacation rental in good condition between guest stays requires quick, organized maintenance. Hasi Aruba connects rental property managers with local professionals who can address issues between bookings — from AC problems to appliance repairs. For rental companies managing multiple units, Hasi Direct provides an organized platform to track assignments and coordinate providers."
      commonTitle="Common vacation rental maintenance needs"
      commonItems={[
        'AC service and repair between guest stays',
        'Plumbing — leaks, blocked drains, water heater issues',
        'Appliance repair — fridge, washing machine, dishwasher',
        'General handyman work and minor repairs',
        'Electrical — outlet issues, lighting, ceiling fans',
        'Painting touch-ups and wall repairs',
        'Furniture repair and assembly',
        'Pool maintenance and cleaning',
        'Outdoor cleaning and pressure washing',
        'Pest control between stays',
        'Lock, door, and window repairs',
        'Roof or waterproofing checks',
      ]}
      extra={<RentalExtra />}
      faqs={[
        {
          q: 'Can Hasi Aruba help coordinate maintenance between guest check-out and check-in?',
          a: 'Yes. You can submit a request for a job as soon as you identify it — before or during a changeover. Provider availability varies, so submitting early gives you more options.',
        },
        {
          q: 'What is Hasi Direct and how is it different?',
          a: 'Hasi Direct is a platform feature for property management companies. It lets you create organized assignments for specific units, track the status of each job, manage provider invoices centrally, and keep a record of all work carried out. It\'s designed for companies handling multiple properties or high volumes of maintenance.',
        },
        {
          q: 'Can I manage multiple rental units through Hasi Aruba?',
          a: 'For individual requests, you can submit one per job. For ongoing, organized management of multiple units, Hasi Direct is the better option. Contact Hasi Aruba to set up a company account.',
        },
        {
          q: 'How quickly can a provider respond to an urgent job?',
          a: 'Response times depend on provider availability and the type of job. There is no guaranteed same-day response. Submitting as early as possible improves your chances of finding an available provider.',
        },
        {
          q: 'What areas of Aruba are covered for vacation rental maintenance?',
          a: 'Providers work across the island, including Palm Beach, Eagle Beach, Noord, Oranjestad, Savaneta, Santa Cruz, and surrounding areas where vacation rentals are common.',
        },
      ]}
      relatedLinks={[
        { href: '/property-maintenance-aruba', label: 'Property Maintenance' },
        { href: '/hasi-direct', label: 'Hasi Direct' },
        { href: '/ac-repair-aruba', label: 'AC Repair' },
        { href: '/maintenance-aruba', label: 'All Maintenance Services' },
      ]}
    />
  );
}
