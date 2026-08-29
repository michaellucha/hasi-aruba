# Hasi Development Rules

- This is an existing production application. Never rebuild the application or replace working systems unless explicitly requested.
- Before implementing a feature, inspect the existing implementation and reuse existing routes, components, database tables, APIs, utilities, styles, authentication, uploads, billing systems, and shared logic whenever possible.
- Do not create duplicate systems just because creating a new one is easier.
- Keep changes focused on the requested feature. Do not redesign, refactor, rename, or modify unrelated areas.
- Preserve existing functionality unless the requested change specifically requires modifying it.

## Compatibility

Hasi Public, Hasi Direct, the Provider Portal, Customer Portal, Organization Portal, and Admin Portal must remain compatible.

- Hasi Direct and Hasi Public are different job sources but should share common infrastructure wherever appropriate.
- Provider fee settlements, payment links, billing records, and Hasi Fee PDFs must support fees from both Hasi Direct and Hasi Public jobs. Keep each job's source identifiable.
- Preserve existing authentication and authorization boundaries between customers, providers, organizations, and admins.
- When working with public/customer request flows, preserve the existing manual request option unless explicitly told to remove it.
- When adding AI functionality, use AI to assist the existing Hasi workflow rather than create a separate competing workflow.
- Uploaded customer photos and files used during a workflow should remain available to the final request or job when appropriate.

## Financial and Database Safety

- Hasi Public and Hasi Direct have related but distinct customer/provider invoice workflows.
- Provider-to-Hasi fee settlement is an existing shared system that combines Hasi Public and Hasi Direct fee entries into monthly provider statements. Always extend this shared settlement system; do not create separate settlement machinery for either job source unless explicitly requested.
- Before changing billing, invoices, statements, payment links, fee PDFs, or settlements, preserve the distinction between customer invoices and provider-to-Hasi fee settlement.
- Never change financial calculations, fee logic, invoice logic, settlement logic, or payment behavior without first understanding the existing implementation.
- Do not make database schema changes unless actually necessary. Before any migration or destructive database change, explain why it is required.
- Prefer extending existing database tables and relationships over creating parallel tables for the same concept.
- Never expose API keys, secrets, credentials, private configuration, or sensitive information to the frontend.
- Do not delete working code, data, migrations, integrations, or functionality without explicit approval.

## Implementation Workflow

- Follow the project's existing design system and UI patterns instead of inventing a different visual style.
- Before a significant implementation, provide a short plan identifying what already exists, what will be reused, which areas need modification, and whether database changes are required.
- After implementation, run the appropriate type checks, tests, and build checks, and report any remaining errors clearly.
