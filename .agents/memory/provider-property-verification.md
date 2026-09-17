---
name: Provider property verification
description: How providers pick properties for provider-created Hasi Direct jobs, how Hostfully properties reach that list, and how admins control it.
---

Providers choose the property for a provider-created Hasi Direct job from a searchable dropdown of every property the organization has enabled (`GET /api/provider/direct/properties?organizationId=`). The list is the organization's assigned Lucha directory entries (`direct_client_org_properties.enabled = true`, `lucha_properties.is_active = true`) minus any whose linked Hostfully listing is inactive. The older `/properties/search` type-ahead endpoint is kept for compatibility but the provider UI no longer uses it.

Hostfully sync imports every active Hostfully property into the Lucha directory: a directory entry with the same normalized name (active or not) is linked (`auto_name`), otherwise a new entry is created and linked (`auto_import`, `created_by = hostfully-sync`). Organizations with `auto_enable_hostfully_properties = true` (switch on the admin org page) then get every Hostfully-linked property assigned automatically — inserts only, `ON CONFLICT DO NOTHING`, so a property an admin un-assigned stays hidden across syncs. Switching the flag on assigns immediately via `autoAssignHostfullyProperties()` in `lib/hostfully.ts`.

An unlisted provider-entered property name is still valid: the job is stored with the typed name and no saved-property link, and flagged for administrator verification. When an administrator selects the correct saved property, update both the link and displayed property name while retaining the original entry in the assignment audit history.

**Why:** Lucha providers report work at any of the organization's Hostfully-managed properties and must be able to pick them without an admin pre-assigning each one; the admin keeps a per-property off switch. Unlisted locations still need to be reportable without waiting for setup.

**How to apply:** Keep organization authorization checks server-side (`providerHasOrganizationAccess`, `organizationHasPropertyAccess`). Extend `organizationSelectableProperties()` in `lib/direct-property-access.ts` rather than building new property queries, and never turn these jobs into public marketplace work.
