# Hasi Aruba – Full Update Including Hasi AI Assist

Please update the existing Hasi Aruba application with the following changes.

Keep the current design, branding, authentication, chat, quotation, provider profiles, saved properties, and other working functionality where possible. Do not rebuild unrelated parts of the platform.

IMPORTANT: This update includes a dedicated **Hasi AI Assist** request-creation experience. Do not treat the assistant as just backend logic. It should be a visible, usable part of the customer request flow for BOTH Hasi Direct and Public Jobs.

---

# 1. Hasi AI Assist – Required Feature

Create/keep a clearly visible **Hasi AI Assist** experience for creating service requests.

The purpose of AI Assist is to let a customer explain the problem naturally instead of filling out a long form.

The customer should be able to type something like:

“The AC in the master bedroom is blowing air but not cooling.”

AI Assist should then:

- Understand what the customer already provided
- Detect/suggest the service category
- Ask only for missing information
- Collect the service property/address using the correct Direct/Public logic
- Accept photos/videos inside the AI Assist conversation
- Organize the information into a structured request
- Generate a clean title and description
- Show a final request preview
- Let the customer edit anything
- Require confirmation before submission

AI Assist must NOT immediately submit a request.

Flow:

**Start AI Assist → Customer explains problem → AI asks only missing questions → Customer uploads media if needed → AI organizes request → Review Your Request → Edit or Confirm & Submit**

AI Assist should be available when creating BOTH:

- **Hasi Direct**
- **Public Jobs**

However, the property/location behavior must be different for each workflow as explained below.

---

# 2. AI Assist Entry Points

Make AI Assist easy to access from the customer side.

When the customer wants to create a request, the system should give them a clear way to start the assisted flow instead of forcing them into a long manual form.

Examples of UI wording:

- **Create with Hasi AI Assist**
- **Describe What You Need**
- **Start AI Assist**

Use the current Hasi design style.

If a manual request option already exists and should remain available, it can stay, but AI Assist should be a primary/easy option.

---

# 3. Hasi Direct and Public Are Different Workflows

These must remain separate workflows.

## Hasi Direct

Hasi Direct is for a customer who is sending a request directly to a specific provider.

Direct customers may already have properties saved in their Hasi account.

Typical Hasi Direct AI Assist flow:

**Select provider → Select/confirm saved property → Start/continue AI Assist → Explain problem → AI asks missing questions → Upload photos/videos → Review request → Confirm & Submit → Request goes only to selected provider**

## Public Job

Public Jobs may be created by a homeowner, tenant, guest, property manager, or someone making a one-time request.

A saved property must NOT be required.

Typical Public AI Assist flow:

**Start AI Assist → Explain problem → AI asks service address/location if missing → AI asks other missing questions → Upload photos/videos → Review request → Confirm & Submit → Job is posted publicly to eligible providers**

---

# 4. Hasi Direct – Saved Property Logic

When creating a Hasi Direct request, check whether the customer has saved properties.

If they have one saved property, show it clearly and allow them to confirm it.

Example:

**Service Property**

Bakval 7B

Buttons:

- **Use This Property**
- **Choose Another Property**

If they have multiple saved properties, let them select the correct one.

If they do not have a saved property, allow them to add or enter a property/location.

Once a saved property is selected, AI Assist should already know the property information.

Do NOT ask the customer to type the address again.

The selected property must be attached to the final Hasi Direct request.

---

# 5. Public Job – Address / Location Logic

For Public Jobs, AI Assist cannot assume the user has a saved property.

If the service location has not already been provided, AI Assist should ask naturally:

**“What is the address or location where the service is needed?”**

If the customer already mentioned the address in the conversation, recognize it and do not ask again.

A Public Job should be allowed even if the customer has no saved property.

If an existing customer does have saved properties, they may optionally choose one, but this should not be required.

---

# 6. Conversational AI Assist Behavior

The assistant should understand context and ask only useful follow-up questions.

Possible questions may include:

- Which room or area is affected?
- When did the problem start?
- Is it urgent?
- Is the equipment completely not working or partially working?
- Is there anything else the provider should know?
- What is the service address/location? (Public only when missing)

Questions should depend on:

- What the customer already said
- The detected service category
- The request type
- What information is actually needed

Do NOT force every customer through the same fixed questionnaire.

Do NOT ask for information that has already been provided.

---

# 7. AI Category Detection

AI Assist should automatically detect or suggest the correct service category from the conversation.

Example:

Customer:

“The bedroom AC is not cooling.”

Suggested category:

**Air Conditioning**

If confidence is low, ask the customer to confirm or choose the category.

Do not silently select an unrelated category.

---

# 8. Photos and Videos Inside AI Assist

Customers must be able to upload photos/videos during the AI Assist conversation.

Media uploaded during that request session should automatically become attachments to that specific request.

The media must later appear in:

- Final Review Your Request screen
- Customer request details
- Provider request details
- Admin request details

Only attach media from the current request session.

Do NOT automatically attach old media from unrelated chats, previous requests, or other jobs.

The customer should not have to upload the same media again after AI Assist finishes.

---

# 9. AI Assist Builds the Structured Request Automatically

Once enough information is collected, AI Assist should automatically convert the conversation into a structured service request.

The customer should NOT be sent to another large form and asked to re-enter everything.

Automatically prepare:

- **Request Type**
- **Title**
- **Service Category**
- **Property / Address**
- **Description / Problem Summary**
- **Room / Area**, when relevant
- **Timing / Urgency**, when relevant
- **Photos / Videos**
- **Other useful details collected during the conversation**

Example:

Customer says:

“The master bedroom AC is blowing air but not cooling. It started today.”

Selected Direct property:

Bakval 7B

AI Assist can prepare:

**Title:** Master Bedroom AC Not Cooling  
**Category:** Air Conditioning  
**Property:** Bakval 7B  
**Description:** The master bedroom AC is blowing air but is not cooling. The issue started today.

AI Assist may clean up wording and grammar, but it must NOT invent information that the customer did not provide.

---

# 10. Final Review Before Submission

This is required for BOTH Hasi Direct and Public Jobs.

AI Assist must NOT create the job immediately after gathering information.

Show a clear final screen/card:

# Review Your Request

Display:

- Request Type
- Title
- Category
- Property / Address
- Description
- Room / Area if applicable
- Timing / Urgency if applicable
- Photos / Videos
- Any other relevant details

Buttons:

- **Edit Request**
- **Confirm & Submit**

Only after the customer taps **Confirm & Submit** should the job actually be created.

---

# 11. Edit Request

If the customer taps **Edit Request**, do not make them restart AI Assist.

Allow them to edit individual information such as:

- Title
- Description
- Category
- Property/address
- Timing
- Attachments

After editing, return them to the Review Your Request screen.

---

# 12. Submission Routing

After confirmation, route the request based on its type.

## Hasi Direct

Send the request only to the provider selected by the customer.

Do NOT publish it to Public Jobs.

## Public Job

Publish the request to eligible providers in the appropriate service category/area.

Do NOT automatically assign it to a provider.

---

# PROVIDER DASHBOARD

# 13. Hasi Direct Must Have Its Own Provider Section

Currently Hasi Direct is mixed with the Public Job tabs.

Change this.

Hasi Direct should have its own dedicated main section/category on the provider dashboard.

Suggested provider navigation:

- **Hasi Direct**
- **Public Jobs**
- **My Jobs**
- **Completed**

If other existing sections are still required, keep them.

But Hasi Direct must NOT just be another filter inside Public Jobs.

---

# 14. Hasi Direct Notification Badge / Counter

New Direct requests should be easy to notice because the customer intentionally selected that provider.

Example:

**Hasi Direct (2)**

or use a visible new-request badge.

Direct requests should stand out more than ordinary public opportunities.

---

# 15. Hasi Direct Request Details

Opening a Hasi Direct request should show the complete request prepared by AI Assist.

Include:

- Job title
- Service category
- Saved property / service location
- Description
- Room/area if relevant
- Photos/videos
- Requested timing/urgency
- Customer information allowed by the platform
- Labor/price information when applicable
- Current request/job status

Keep the existing Hasi Direct pricing, quotation, and chat functionality unless it conflicts with this new flow.

---

# PUBLIC JOBS

# 16. Improve the Public Interested System

For Public Jobs, improve the current **Interested** system.

When a provider taps **Interested**, that provider must be saved as interested on that specific request.

On the customer side show something like:

**3 Providers Interested**

The customer should be able to open the interested-provider list and review the providers.

Do NOT automatically assign the job when a provider taps Interested.

---

# 17. Provider Interest + Optional Estimate

When a provider taps **Interested**, allow them to optionally provide:

**Estimated Labor Price: AWG ___**

**Message: ___**

The price estimate must be:

- Optional
- Clearly labeled as an estimate
- Non-binding
- Separate from an official quotation

A provider should still be allowed to show interest without entering an estimate.

Preserve the existing official quotation system for jobs that require a formal quotation.

Do not duplicate the existing estimate comparison/quotation functionality if it already exists; connect this flow to it.

---

# 18. Customer Reviews Interested Providers

For a Public Job, the customer should be able to see who is interested.

Display useful information such as:

- Provider/business name
- Profile photo/logo
- Service category
- Rating/reviews if available
- Initial estimated price if submitted
- Provider message
- Existing relevant provider profile information

The customer decides which provider they want to continue with.

---

# 19. Customer Selects a Provider

Once the customer chooses a provider from the Public Job interest list, use the existing Hasi customer/provider chat system.

Public flow:

**AI Assist creates request → Customer confirms → Request becomes Public Job → Eligible providers see job → Provider taps Interested → Optional estimate/message → Customer sees interested providers → Customer selects provider → Existing chat continues → Official quotation/price agreement if needed → Job proceeds**

Do not automatically choose the first provider who shows interest.

---

# 20. Hasi Direct Full Flow

**Customer chooses provider → Customer selects/confirms saved property → AI Assist starts → Customer explains issue → AI asks missing questions → Customer uploads media → AI prepares structured request → Review Your Request → Customer confirms → Request appears only inside selected provider's Hasi Direct section → Provider responds/chats/quotes using existing Direct functionality**

---

# 21. Public Full Flow

**Customer starts AI Assist → Customer explains issue → AI collects service location if needed → AI asks remaining useful questions → Customer uploads media → AI prepares structured request → Review Your Request → Customer confirms → Public Job is created → Eligible providers show interest → Customer compares providers → Customer selects provider → Existing chat/quotation process continues**

---

# 22. Important Direct vs Public Property Difference

This distinction is required.

## Hasi Direct

Prefer the customer's **saved property**.

The customer should select/confirm a saved property and AI Assist should use its stored address/details automatically.

## Public Job

A saved property is **not required**.

AI Assist should ask for the service address/location when missing.

This allows guests, tenants, homeowners, and one-time users to create Public Jobs without first creating a saved property.

---

# 23. Keep Request AI Assist Separate From Job Chat

Do not remove the existing Hasi chat system.

The **Hasi AI Assist conversation** is specifically for creating and structuring the initial service request.

Once a provider becomes involved, use the existing customer/provider job chat for communication.

Do not mix old job-chat messages into the AI Assist request summary.

---

# 24. Preserve Existing Working Features

Do not remove or break existing working functionality unless it directly conflicts with this updated flow.

Preserve/reuse where applicable:

- Authentication/accounts
- Customer profiles
- Provider profiles
- Saved properties
- Provider categories/services
- Existing customer/provider chat
- Quotations
- Estimate comparison
- Labor/pricing functionality
- Notifications
- Job statuses
- Admin tools
- Existing media upload/storage
- Request/job history

Reuse current database models/components where practical instead of building duplicate systems.

---

# 25. Main UX Goal

The customer experience should feel extremely simple:

**Open Hasi AI Assist → Explain what is wrong → Answer only missing questions → Upload photos/videos → AI prepares everything → Review → Confirm**

For Hasi Direct, it should be even faster because Hasi can use the customer's saved property.

For Public Jobs, AI Assist should collect the address/location without requiring a saved property.

On the provider side:

- Hasi Direct has its own dedicated section
- Public Jobs remain separate
- Providers can show interest
- Estimates are optional and non-binding
- Customers can see who is interested
- Customers choose a provider
- Existing chat and official quotation tools continue afterward

Please implement these changes into the existing Hasi Aruba application while keeping the current visual style and all compatible working features intact.
