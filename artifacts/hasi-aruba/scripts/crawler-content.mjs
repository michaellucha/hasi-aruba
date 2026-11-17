/**
 * Short, crawlable summaries for public pages.
 *
 * The React app remains the source of the interactive experience. These
 * summaries are placed in the initial HTML shell so a crawler can understand
 * the page before JavaScript runs. The app uses createRoot and replaces this
 * content during startup.
 */

const serviceLinks = [
  { href: '/maintenance-aruba', label: 'Maintenance services in Aruba' },
  { href: '/handyman-aruba', label: 'Handyman services in Aruba' },
  { href: '/ac-repair-aruba', label: 'AC repair and service in Aruba' },
  { href: '/services/plumbing', label: 'Plumbing services in Aruba' },
  { href: '/electrical-services-aruba', label: 'Electrical services in Aruba' },
  { href: '/property-maintenance-aruba', label: 'Property maintenance in Aruba' },
  { href: '/vacation-rental-maintenance-aruba', label: 'Vacation rental maintenance in Aruba' },
];

const discoveryLinks = [
  { href: '/', label: 'Hasi Aruba home' },
  { href: '/services', label: 'Browse maintenance services' },
  { href: '/providers', label: 'Find maintenance professionals' },
  { href: '/how-it-works', label: 'How Hasi Aruba works' },
  { href: '/hasi-direct', label: 'Hasi Direct for property companies' },
  { href: '/for-providers', label: 'Join Hasi Aruba as a provider' },
  { href: '/about', label: 'About Hasi Aruba' },
  { href: '/contact', label: 'Contact Hasi Aruba' },
];

const commonHowItWorks = {
  heading: 'How Hasi Aruba works',
  list: [
    'Describe your maintenance job, preferred timeframe, and budget range.',
    'Local professionals review the request and may respond with a quote or inspection offer.',
    'Compare responses and choose the provider that fits your needs.',
  ],
};

const commonServiceSection = {
  heading: 'Maintenance services in Aruba',
  paragraphs: [
    'Hasi Aruba helps customers and property companies find local professionals for maintenance work across Aruba.',
  ],
  list: [
    'Handyman work and general repairs',
    'Air conditioning service and repair',
    'Plumbing and electrical work',
    'Property, vacation rental, and commercial maintenance',
  ],
  links: serviceLinks,
};

export const CRAWLER_CONTENT = {
  '/': {
    h1: 'Maintenance professionals in Aruba',
    intro: 'Hasi Aruba connects customers and property companies with local maintenance professionals in Aruba. Submit a request, compare responses, and choose who works for you.',
    sections: [
      commonHowItWorks,
      commonServiceSection,
      {
        heading: 'Ready to get started?',
        paragraphs: ['Submit a maintenance request to describe the work you need and receive options from local professionals.'],
        links: [{ href: '/request', label: 'Submit a maintenance request' }],
      },
    ],
  },
  '/how-it-works': {
    h1: 'How Hasi Aruba works',
    intro: 'Submit a maintenance request, receive responses from local professionals in Aruba, and choose the right provider for your job.',
    sections: [
      {
        heading: 'Three simple steps',
        list: commonHowItWorks.list,
      },
      {
        heading: 'Your contact details stay private',
        paragraphs: ['Your phone number and email address are kept private while providers review your request. Your information is shared only after you select a provider.'],
      },
      {
        heading: 'Quotation and inspection options',
        paragraphs: ['Depending on the job, a provider may offer a quote from your description or propose an on-site inspection before confirming a price.'],
        links: [{ href: '/request', label: 'Submit a maintenance request' }],
      },
      {
        heading: 'Frequently asked questions',
        list: [
          'You can submit a request without creating an account.',
          'Responses depend on provider availability and the complexity of the job.',
          'You decide which provider to contact after reviewing responses.',
        ],
        links: serviceLinks,
      },
    ],
  },
  '/services': {
    h1: 'Maintenance services in Aruba',
    intro: 'Browse maintenance service categories available in Aruba and submit a request to connect with local professionals.',
    sections: [
      {
        heading: 'Services available through Hasi Aruba',
        list: [
          'Handyman and maintenance: repairs, painting, tiling, carpentry, masonry, moving, and TV mounting',
          'Plumbing',
          'Electrical work, including security cameras and alarms',
          'Air conditioning',
          'Appliances: washer, dryer, fridge, oven, and dishwasher repair',
          'Pool and garden',
          'Cleaning, including deep cleaning of sofas, mattresses, carpets, and upholstery',
          'Pest control',
          'Roofing and waterproofing',
        ],
        links: serviceLinks,
      },
      {
        heading: 'Find help for your job',
        paragraphs: ['Choose a service category to start a request. Include the location, timeframe, budget range, and useful photos or videos when relevant.'],
        links: [{ href: '/request', label: 'Start a maintenance request' }, { href: '/how-it-works', label: 'Learn how requests work' }],
      },
    ],
  },
  '/providers': {
    h1: 'Maintenance providers in Aruba',
    intro: 'Browse maintenance professionals in Aruba for handyman work, AC service, plumbing, electrical work, property maintenance, and more.',
    sections: [
      {
        heading: 'Find a local professional',
        paragraphs: ['Hasi Aruba helps customers review provider profiles, service areas, ratings, and experience before choosing who to contact. Provider availability depends on the job and location.'],
        links: [{ href: '/request', label: 'Submit a request for your job' }, ...serviceLinks],
      },
      {
        heading: 'For maintenance professionals',
        paragraphs: ['Providers can apply to join the Hasi Aruba network, review relevant requests, respond with quotes or inspection offers, and build their reputation through completed work.'],
        links: [{ href: '/for-providers', label: 'Learn about joining Hasi Aruba as a provider' }],
      },
    ],
  },
  '/about': {
    h1: 'About Hasi Aruba',
    intro: 'Hasi Aruba is a platform connecting customers and property companies with local maintenance professionals in Aruba.',
    sections: [
      {
        heading: 'Our mission',
        paragraphs: ['We make it easier to describe maintenance work, compare local options, and choose a professional with confidence. Hasi Aruba is built for the needs of people who live in, visit, and manage property in Aruba.'],
      },
      {
        heading: 'Maintenance across Aruba',
        paragraphs: ['The platform covers common services such as handyman work, AC, plumbing, electrical, cleaning, pool, garden, and property maintenance.'],
        links: [...serviceLinks, { href: '/hasi-direct', label: 'Explore organized maintenance with Hasi Direct' }],
      },
      {
        heading: 'Learn more',
        links: [
          { href: '/how-it-works', label: 'See how Hasi Aruba works' },
          { href: '/contact', label: 'Contact Hasi Aruba' },
          { href: '/request', label: 'Start a maintenance request' },
        ],
      },
    ],
  },
  '/contact': {
    h1: 'Contact Hasi Aruba',
    intro: 'Get in touch with Hasi Aruba about maintenance services, property operations, or provider support in Aruba.',
    sections: [
      {
        heading: 'How to reach us',
        paragraphs: ['For general questions, email support@hasiaruba.com. Customers can also start a maintenance request online, and property companies can ask about Hasi Direct.'],
        links: [
          { href: 'mailto:support@hasiaruba.com', label: 'Email Hasi Aruba at support@hasiaruba.com' },
          { href: '/request', label: 'Start a maintenance request' },
          { href: '/hasi-direct', label: 'Learn about Hasi Direct' },
        ],
      },
      {
        heading: 'Explore Hasi Aruba',
        links: discoveryLinks.filter((link) => !['/', '/contact'].includes(link.href)),
      },
    ],
  },
  '/apply': {
    h1: 'Join Hasi Aruba as a provider',
    intro: 'Apply to join the Hasi Aruba professional network and connect with customers looking for maintenance services in Aruba.',
    sections: [
      {
        heading: 'Work with customers across Aruba',
        paragraphs: ['Hasi Aruba helps maintenance professionals receive relevant job requests, respond with quotes or inspection offers, and build a client base through completed work.'],
        links: [{ href: '/for-providers', label: 'See how Hasi Aruba works for providers' }],
      },
      {
        heading: 'Service categories',
        list: ['Handyman', 'Air conditioning', 'Plumbing', 'Electrical', 'Painting and carpentry', 'Cleaning, pool, garden, and property maintenance'],
        links: [{ href: '/contact', label: 'Contact Hasi Aruba with questions about applying' }],
      },
    ],
  },
  '/terms': {
    h1: 'Terms of Service',
    intro: 'Read the Hasi Aruba terms and conditions for using the platform.',
    sections: [{ heading: 'Using Hasi Aruba', paragraphs: ['These terms describe the rules that apply when customers, providers, and property companies use Hasi Aruba.'] }],
  },
  '/privacy': {
    h1: 'Privacy Policy',
    intro: 'Read the Hasi Aruba privacy policy and learn how personal information is handled.',
    sections: [{ heading: 'Your privacy matters', paragraphs: ['Hasi Aruba explains how information is collected, used, protected, and shared when you use the platform.'] }],
  },
  '/maintenance-aruba': {
    h1: 'Maintenance services in Aruba',
    intro: 'Hasi Aruba helps customers and property companies connect with local maintenance professionals in Aruba. Submit a request, describe your job, and receive responses from providers who are available and interested.',
    sections: [
      commonServiceSection,
      commonHowItWorks,
      {
        heading: 'Areas served in Aruba',
        paragraphs: ['Providers cover major areas including Noord, Palm Beach, Oranjestad, Santa Cruz, Savaneta, Paradera, and San Nicolas.'],
      },
      {
        heading: 'Frequently asked questions',
        list: ['Submitting a request is free.', 'Your contact details stay private until you choose a provider.', 'Response times vary by provider and job type.'],
        links: [{ href: '/how-it-works', label: 'Read how Hasi Aruba works' }, { href: '/request', label: 'Submit a maintenance request' }],
      },
    ],
  },
  '/handyman-aruba': {
    h1: 'Find a handyman in Aruba',
    intro: 'Submit a request for repairs, furniture assembly, installations, and other small jobs, then receive responses from local handyman professionals.',
    sections: [
      {
        heading: 'Common handyman jobs',
        list: ['Furniture assembly and installation', 'Minor interior repairs', 'Door, window, and fixture repairs', 'Shelves, curtain rods, and TV mounts', 'Painting touch-ups and odd jobs'],
        links: [{ href: '/request?category=handyman', label: 'Request a handyman' }],
      },
      commonHowItWorks,
      {
        heading: 'Handyman services in Aruba',
        paragraphs: ['Providers cover areas including Noord, Palm Beach, Oranjestad, Santa Cruz, Savaneta, and other parts of Aruba. Review profiles and responses before choosing a professional.'],
        links: [{ href: '/maintenance-aruba', label: 'Explore all maintenance services' }, { href: '/services', label: 'Browse service categories' }],
      },
    ],
  },
  '/ac-repair-aruba': {
    h1: 'AC repair and service in Aruba',
    intro: 'Hasi Aruba connects you with local AC technicians and service providers for diagnosis, repairs, routine maintenance, and new installations.',
    sections: [
      {
        heading: 'Common AC problems and services',
        list: ['AC not cooling or cooling unevenly', 'Water leaks, noise, or power issues', 'Routine service and filter cleaning', 'Refrigerant checks and thermostat work', 'Outdoor unit inspection and new installations'],
        links: [{ href: '/request?category=air-conditioning', label: 'Request AC service' }],
      },
      commonHowItWorks,
      {
        heading: 'AC service for homes and businesses',
        paragraphs: ['Describe the make, model, symptoms, and preferred timeframe. Some jobs can be quoted from a description, while refrigerant or component issues may need an inspection.'],
        links: [{ href: '/property-maintenance-aruba', label: 'Property maintenance in Aruba' }, { href: '/vacation-rental-maintenance-aruba', label: 'Vacation rental maintenance in Aruba' }],
      },
    ],
  },
  '/services/plumbing': {
    h1: 'Plumbing services in Aruba',
    intro: 'Hasi Aruba helps customers request plumbing service and connect with available local professionals for drains, leaks, toilets, fixtures, water heaters, and more.',
    sections: [
      {
        heading: 'Common plumbing problems',
        list: ['Clogged and slow drains', 'Water leaks and pipe repairs', 'Toilet, faucet, sink, and shower repairs', 'Water heater service', 'Plumbing for homes, apartments, vacation rentals, and commercial properties'],
        links: [{ href: '/request?category=plumbing', label: 'Request plumbing service' }],
      },
      commonHowItWorks,
      {
        heading: 'Plumbing help across Aruba',
        paragraphs: ['Providers serve areas including Noord, Palm Beach, Oranjestad, Santa Cruz, Savaneta, Paradera, San Nicolas, and surrounding areas. Photos or videos can help explain the issue.'],
      },
      {
        heading: 'Frequently asked questions',
        list: ['You can request drain cleaning, leak repair, toilet repair, and other plumbing work.', 'Submitting a plumbing request is free and does not require an account.', 'Urgent requests can be marked as a priority, but response times are not guaranteed.'],
        links: [{ href: '/services', label: 'Browse all maintenance services' }, { href: '/how-it-works', label: 'Learn how requests work' }],
      },
    ],
  },
  '/plumbing-aruba': {
    h1: 'Plumbing services in Aruba',
    intro: 'This legacy plumbing page has moved. Hasi Aruba provides plumbing services through the current plumbing service page.',
    sections: [{ heading: 'Current plumbing service page', links: [{ href: '/services/plumbing', label: 'Visit Plumbing Services in Aruba' }] }],
  },
  '/electrical-services-aruba': {
    h1: 'Electrical services in Aruba',
    intro: 'Hasi Aruba connects customers with local electricians in Aruba for wiring, outlets, breaker issues, lighting, and safety checks.',
    sections: [
      {
        heading: 'Common electrical jobs',
        list: ['Outlet and light switch installation', 'Breaker and electrical panel issues', 'Wiring and rewiring', 'Indoor and outdoor lighting', 'Ceiling fans, safety inspections, and new circuits'],
        links: [{ href: '/request?category=electrical', label: 'Request electrical service' }],
      },
      commonHowItWorks,
      {
        heading: 'Electrical work in Aruba',
        paragraphs: ['Describe the issue and property type. Simple work may be quoted from a description, while panel upgrades and fault diagnosis typically need an on-site assessment.'],
        links: [{ href: '/maintenance-aruba', label: 'Explore all maintenance services' }, { href: '/contact', label: 'Contact Hasi Aruba' }],
      },
    ],
  },
  '/property-maintenance-aruba': {
    h1: 'Property maintenance in Aruba',
    intro: 'Hasi Aruba connects property owners and managers with local professionals for ongoing maintenance across homes, rental units, and commercial spaces.',
    sections: [
      {
        heading: 'Property maintenance services',
        list: ['Handyman, AC, plumbing, and electrical work', 'Painting, carpentry, doors, and windows', 'Roofing, waterproofing, tiling, and floors', 'Pool, garden, cleaning, pest control, and appliance repair'],
        links: [{ href: '/hasi-direct', label: 'Explore Hasi Direct for property companies' }, { href: '/request', label: 'Submit a property maintenance request' }],
      },
      commonHowItWorks,
      {
        heading: 'For property managers',
        paragraphs: ['For multiple properties or regular maintenance schedules, Hasi Direct provides organized assignments, provider coordination, and invoice tracking.'],
        links: [{ href: '/vacation-rental-maintenance-aruba', label: 'Vacation rental maintenance in Aruba' }, { href: '/hasi-direct', label: 'Learn about Hasi Direct' }],
      },
    ],
  },
  '/vacation-rental-maintenance-aruba': {
    h1: 'Vacation rental maintenance in Aruba',
    intro: 'Hasi Aruba connects vacation rental managers with local professionals for maintenance between guest stays, including AC, plumbing, appliance repair, and handyman work.',
    sections: [
      {
        heading: 'Common vacation rental maintenance needs',
        list: ['AC and plumbing between guest stays', 'Appliance repair and handyman work', 'Electrical, lighting, and ceiling fans', 'Painting, furniture, pool, outdoor, and pest maintenance'],
        links: [{ href: '/hasi-direct', label: 'Learn about Hasi Direct for rental managers' }, { href: '/request', label: 'Submit a maintenance request' }],
      },
      commonHowItWorks,
      {
        heading: 'Coordinated maintenance for rental managers',
        paragraphs: ['Hasi Direct helps property management companies track assignments per unit, log invoices, and coordinate providers through one organized platform.'],
        links: [{ href: '/property-maintenance-aruba', label: 'Property maintenance in Aruba' }, { href: '/contact', label: 'Contact Hasi Aruba' }],
      },
    ],
  },
  '/hasi-direct': {
    h1: 'Hasi Direct — organized maintenance for property companies',
    intro: 'Hasi Direct is an organized maintenance solution for property management companies and rental operators in Aruba. Track assignments, manage invoices, and coordinate providers.',
    sections: [
      {
        heading: 'What Hasi Direct provides',
        list: ['Organized assignments per property or unit', 'Invoice tracking per assignment', 'Provider coordination', 'Multi-property support'],
      },
      {
        heading: 'How to get started',
        list: ['Contact Hasi Aruba via the contact page to discuss your needs.', 'Set up a company account configured for your properties and team.', 'Create assignments, coordinate providers, and track work across your portfolio.', 'Review invoices and record payments as work is completed.'],
        links: [{ href: '/contact', label: 'Contact Hasi Aruba about Hasi Direct' }],
      },
      {
        heading: 'Who Hasi Direct is for',
        paragraphs: ['Hasi Direct is designed for property management companies, vacation rental operators, HOAs, and organizations that coordinate maintenance for multiple properties.'],
        links: [{ href: '/property-maintenance-aruba', label: 'Property maintenance in Aruba' }, { href: '/vacation-rental-maintenance-aruba', label: 'Vacation rental maintenance in Aruba' }],
      },
    ],
  },
  '/for-providers': {
    h1: 'Work with Hasi Aruba as a maintenance professional',
    intro: 'Hasi Aruba connects maintenance professionals with customers and property companies across Aruba. Receive job requests, respond with quotes, and build a client base through the platform.',
    sections: [
      {
        heading: 'Why join Hasi Aruba?',
        list: ['Receive relevant requests in your service area and categories.', 'Choose which jobs match your skills and availability.', 'Track jobs and invoices through the platform.', 'Build your reputation with customer reviews.'],
        links: [{ href: '/apply', label: 'Apply to join Hasi Aruba' }],
      },
      {
        heading: 'Service categories',
        list: ['Handyman and general repairs', 'Air conditioning, plumbing, and electrical work', 'Carpentry, painting, tiling, and roofing', 'Garden, pool, cleaning, pest control, and appliance repair'],
      },
      {
        heading: 'How it works for providers',
        list: ['Review relevant customer and property requests.', 'Send a quote or inspection offer.', 'Get selected and confirm the job details.', 'Submit invoices and track payment status.'],
        links: [{ href: '/services', label: 'View service categories' }, { href: '/contact', label: 'Contact Hasi Aruba' }],
      },
    ],
  },
};

export const CRAWLER_DISCOVERY_LINKS = discoveryLinks;