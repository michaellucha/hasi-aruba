# Hasi Direct – Provider AI Job Creation Using Organizations + Pricing Logic

Please create a **new separate feature/task for Provider AI Job Creation inside Hasi Direct**.

This is different from:

- Customer Hasi AI Assist
- Public Jobs
- Existing Provider Hasi Assist for quotations, replies, progress updates, invoices, translations, etc.

The purpose of this feature is to allow a provider to use **Hasi AI Assist to create a brand-new Hasi Direct job that does not already exist in the system**.

This is useful when work is reported outside Hasi, for example through WhatsApp, phone, email, in person, or directly by an organization/property manager, and the provider wants to add that work into Hasi.

## IMPORTANT: Hasi Direct Uses Organizations

Do NOT create a separate customer/property structure for this feature.

Hasi Direct already works through:

**Organization → Property → Job**

Provider AI Job Creation must reuse the existing:

- Organizations
- Organization memberships/access
- Properties
- Saved property addresses/details
- Hasi Direct permissions
- Existing job lifecycle
- Chat
- Pricing/quotations
- Notifications
- Media handling
- Property/job history

Do not duplicate these systems.

# 1. Provider Entry Point

Inside the provider's Hasi Direct area, add a clear action:

**Create New Job**

Then allow:

**Create with Hasi AI Assist**

This should clearly create a new job inside Hasi Direct.

It should NOT create a Public Job.

# 2. Select Organization First

Because Hasi Direct is organization-based, the provider must first select the correct organization.

Flow:

**Provider Dashboard → Hasi Direct → Create New Job → Select Organization**

If the provider has access to only one organization, it can be automatically selected, but still clearly display the organization being used.

If the provider has access to multiple organizations, show only organizations they are authorized to work with.

Do NOT allow a provider to create a Direct job for an organization they do not have access to.

# 3. Select Property

After the organization is selected, show the properties belonging to that organization.

Flow:

**Select Organization → Select Property**

Only show properties associated with the selected organization.

Display enough information to identify the property, such as:

- Property name
- Address
- Unit/property identifier if applicable

Once the provider selects the property, Hasi should already know the saved address and property information.

Do NOT ask the provider to type the address again.

# 4. Start Hasi AI Assist

After Organization and Property are selected, start the AI-assisted job creation conversation.

The provider should be able to describe the issue naturally.

Example:

> “The master bedroom AC is blowing air but it isn't cooling. They noticed it this morning and want someone to check it tomorrow.”

Hasi AI Assist should understand what was already provided and ask only for missing information.

# 5. Information AI Assist Can Collect

Depending on the job, AI Assist should be able to collect:

- Service category
- Job title
- Problem/job description
- Room or area
- Priority/urgency
- Appointment date
- Appointment time
- Access instructions if applicable
- Photos/videos
- Service/labor price if known
- Estimate if applicable
- Internal/provider notes if supported
- Other relevant job information already supported by Hasi Direct

Do NOT force every job through the exact same questionnaire.

The questions should depend on what the provider already said and what information is actually missing.

# 6. Understand Existing Information

If the provider says:

> “The pool pump at the property stopped working this morning and it needs to be checked urgently.”

AI Assist should already recognize:

**Area:** Pool  
**Issue:** Pool pump stopped working  
**Started:** This morning  
**Priority:** Urgent

It should not ask those same questions again.

# 7. Category Detection

Hasi AI Assist should automatically detect or suggest the service category.

Examples:

AC not cooling → **Air Conditioning**

Leaking toilet → **Plumbing**

Pool pump issue → **Pool / Pool Maintenance**

Electrical outlet not working → **Electrical**

If the AI is uncertain, ask the provider to confirm or select the category.

Do not silently choose an unrelated category.

# 8. Automatic Job Title and Description

AI Assist should convert the conversation into a clean structured job.

Example:

Provider says:

> “The AC in the master bedroom is blowing air but isn't cooling. They noticed it today.”

AI prepares:

**Title:** Master Bedroom AC Not Cooling

**Category:** Air Conditioning

**Description:** The master bedroom AC is blowing air but is not cooling. The issue was first noticed today.

AI may clean up grammar and organize the information.

It must NOT invent facts that were never provided.

# 9. Photos and Videos

Allow providers to upload photos/videos directly during the AI Assist conversation.

Anything uploaded during this job-creation session should automatically become an attachment to that job.

The provider should not need to upload the same files again afterward.

Attachments should appear in the appropriate existing areas, including:

- Review Job screen
- Hasi Direct job details
- Organization/property history
- Provider job view
- Admin view where applicable
- Organization/customer view where existing permissions allow it

Only attach files from the current job-creation session.

Do not attach unrelated media from previous jobs or conversations.

# 10. Appointment / Timing

If the provider gives timing information naturally, AI Assist should recognize it.

Example:

> “They want someone tomorrow after 11 AM.”

This should become structured appointment/timing information.

If the timing is unclear, AI Assist can ask for clarification.

Do not invent an appointment date or time.

# 11. Price / Estimate Logic

For provider-created Hasi Direct jobs, the provider should have fast common service/labor price options:

- **AWG 45**
- **AWG 55**
- **AWG 65**
- **Custom amount**
- **To be determined**

The exact amount depends on the type of job and situation.

Hasi AI Assist may suggest one of the common amounts based on the job details, but it must NOT automatically finalize or charge a price without provider confirmation.

Examples:

For a simpler visit, AI may suggest:

**Suggested service price: AWG 45**

For a more involved visit, it may suggest:

**Suggested service price: AWG 55**

or:

**Suggested service price: AWG 65**

The provider must always be able to:

- Select AWG 45
- Select AWG 55
- Select AWG 65
- Enter another custom amount
- Leave the price as **To be determined**
- Create/send a quotation later

The amount may depend on things such as:

- Type of work
- Complexity
- Time required
- Urgency
- Materials
- Travel
- Additional work discovered
- Other relevant factors

If the provider already gives a price during the AI conversation, use that amount.

Example:

> “Charge 45 florin for the visit.”

AI should recognize:

**Service/Labor Price: AWG 45**

If the provider says:

> “Charge 65.”

AI should recognize:

**Service/Labor Price: AWG 65**

Do not ask for the price again unless clarification is needed.

If no price is confirmed, do NOT invent one.

Show:

**Price: To be determined**

The provider should still be able to create the job and use the existing quotation/pricing workflow later.

IMPORTANT:

Reuse the existing Hasi Direct pricing and quotation system.

Do NOT create a separate pricing engine just for AI Job Creation.

# 12. Final Review Job Screen

AI Assist must NEVER immediately create the job.

Once enough information has been gathered, show:

# Review Job

Display:

**Organization**

**Property**

**Address**

**Title**

**Category**

**Description**

**Room / Area**

**Priority**

**Appointment / Timing**

**Service/Labor Price or Estimate**, if entered

**Photos / Videos**

**Other relevant information**

Buttons:

**Edit Job**

**Confirm & Create Job**

Only after the provider selects **Confirm & Create Job** should the job actually be created.

# 13. Editing Before Creation

If the provider chooses **Edit Job**, do not make them restart the AI conversation.

Allow individual fields to be corrected, including:

- Organization
- Property
- Title
- Category
- Description
- Room/area
- Priority
- Appointment
- Price
- Attachments

If the organization changes, automatically revalidate the property.

A property belonging to Organization A must never remain selected after switching to Organization B.

After editing, return the provider to the Review Job screen.

# 14. Where the Created Job Goes

Once confirmed, create the job directly inside the existing Hasi Direct workflow for that Organization → Property.

It should appear wherever Direct jobs are normally managed, such as:

**Hasi Direct / My Jobs / Active Jobs**

Use the existing status/job lifecycle already implemented.

Most importantly:

**This is NOT a Public Job.**

It must NOT:

- Appear in Public Jobs
- Appear in the marketplace
- Ask other providers to show interest
- Trigger provider bidding
- Trigger Public Job interest logic

The job belongs directly to the provider and the organization/property relationship.

# 15. Organization and Property History

Because the job belongs to an existing organization/property, it should become part of that property's normal service/job history.

For example, the property history may later show:

- AC repair
- Plumbing issue
- Pool repair
- Appliance replacement
- Electrical repair

Reuse the existing job/property history system if one already exists.

# 16. Keep Existing Provider Hasi Assist

Do NOT replace the existing Provider Hasi Assist.

Providers should still be able to use AI for existing functionality such as:

- Drafting customer responses
- Creating quotation descriptions
- Progress updates
- Completion descriptions
- Invoice descriptions
- Translations
- Other existing provider AI tools

This feature simply adds another capability:

**Create New Job with Hasi AI Assist**

# 17. Keep Customer AI Assist Separate

There should be three clearly different AI uses in the platform.

## Customer Hasi AI Assist

Used by customers/users to create a service request.

Depending on the workflow, this may become:

- Hasi Direct request
- Public Job

## Provider AI Job Creation

Used by an authorized provider to create a brand-new job directly inside an existing:

**Organization → Property**

Hasi Direct workflow.

It does NOT create a marketplace opportunity.

## Existing Provider Hasi Assist

Used to help the provider manage work after a request/job already exists.

Examples:

- Replies
- Quotations
- Progress updates
- Completion notes
- Invoice descriptions
- Translations

Do not combine these three concepts into one confusing workflow.

# 18. Permissions

Provider AI Job Creation must respect all existing Hasi Direct permissions.

A provider should only be able to:

- See organizations they have access to
- See properties within those organizations
- Create jobs where their existing permissions allow them to

Do not weaken authorization rules for AI creation.

# 19. Public Jobs Must Stay Completely Separate

Do not change the Public Jobs marketplace behavior as part of this feature unless shared components require a technical update.

The Public workflow remains:

**Customer creates Public request → Eligible providers see it → Providers show interest → Customer reviews providers → Customer selects provider → Job proceeds**

A provider-created Hasi Direct job must never accidentally enter this workflow.

# 20. Example Complete Provider Flow

Provider opens:

**Hasi Direct → Create New Job**

Provider selects:

**Organization:** Lucha Aruba

Then selects:

**Property:** Bakval 7B

Provider chooses:

**Create with Hasi AI Assist**

Provider types:

> “The master bedroom AC is blowing air but not cooling. It started today and they want someone tomorrow morning.”

AI detects:

**Category:** Air Conditioning  
**Area:** Master Bedroom  
**Issue:** AC not cooling  
**Started:** Today  
**Appointment:** Tomorrow morning

If priority is unknown, AI can ask:

> “Would you consider this urgent?”

If price has not been entered, AI can present the common quick options:

**AWG 45 / AWG 55 / AWG 65 / Custom / To be determined**

The AI may suggest one amount, but the provider must confirm it.

Provider uploads two photos.

AI prepares:

**Organization:** Lucha Aruba  
**Property:** Bakval 7B  
**Address:** Existing saved property address  
**Title:** Master Bedroom AC Not Cooling  
**Category:** Air Conditioning  
**Area:** Master Bedroom  
**Description:** The master bedroom AC is blowing air but is not cooling. The issue started today.  
**Appointment:** Tomorrow morning  
**Priority:** Provider's answer  
**Service Price:** Provider-selected amount or To be determined  
**Attachments:** 2 photos

Then show:

# Review Job

Buttons:

**Edit Job**

**Confirm & Create Job**

After confirmation, create the job directly inside that organization's Hasi Direct workflow.

It must never appear in Public Jobs.

# Main Goal

A provider should be able to receive a maintenance issue outside of Hasi and add it into Hasi Direct within a minute or two without filling out a long manual form.

The experience should be:

**Select Organization → Select Property → Tell Hasi AI Assist what happened → AI understands existing information → Answer only missing questions → Upload photos/videos → Choose AWG 45 / 55 / 65, custom, or leave price open → Review → Confirm → Hasi Direct job created**

Please build this as a separate feature/task while reusing the existing Hasi Direct:

**Organization → Property → Job**

architecture, permissions, pricing, chat, media, notifications, and job lifecycle instead of building duplicate systems.
