# Hasi Aruba – Full Customer Request Flow + Provider Dashboard Update

Please update the existing Hasi Aruba application with the following changes.

Keep the current design, branding, authentication, chat, quotation, provider profiles, saved properties, and other working functionality where possible. Do not rebuild unrelated parts of the platform.

The goal is to make request creation much easier for customers while clearly separating **Hasi Direct** from **Public Jobs** on both the customer and provider side.

---

# 1. Use One Smart Request Assistant for Both Direct and Public

The Hasi request assistant should be available for both:

- **Hasi Direct**
- **Public Jobs**

However, the assistant must behave differently depending on which request type the customer is creating.

The assistant should understand what the customer already said and ask only for information that is still missing.

It should never make the customer repeat information unnecessarily.

---

# 2. Hasi Direct and Public Are Different Workflows

These must remain separate workflows.

## Hasi Direct

Hasi Direct is for a customer who is sending a request directly to a specific provider.

Direct customers may already have properties saved in their Hasi account.

Because of this, the assistant should use the customer's saved property information instead of asking them to manually type the address every time.

Typical Hasi Direct flow:

**Select provider → Select/confirm saved property → Explain problem → Assistant asks missing questions → Upload photos/videos if needed → Review request → Confirm & Submit → Request goes directly to selected provider**

## Public Job

Public Jobs may be created by different types of users, including someone who does not have a saved property.

For example:

- Homeowner
- Tenant
- Guest
- Property manager
- Someone making a one-time service request

Because of this, the Public assistant must collect the service address/location if it is not already available.

Typical Public flow:

**Explain problem → Assistant asks address/location and other missing questions → Upload photos/videos if needed → Review request → Confirm & Submit → Job is posted publicly to eligible providers**

---

# 3. Hasi Direct – Saved Property Logic

When a customer starts a Hasi Direct request, check whether they have saved properties.

If they have one saved property, show it clearly and let them confirm it.

Example:

**Service Property**

Bakval 7B

Buttons:

- **Use This Property**
- **Choose Another Property**

If they have multiple saved properties, let them select the correct one.

If they do not have a saved property, allow them to add or enter a property/location.

Do not ask the customer to type the address again when they already selected a saved property.

The selected property's information should automatically be connected to the service request.

Use the existing saved property data wherever possible.

---

# 4. Public Job – Address / Location Logic

For Public Jobs, the assistant cannot assume the user has a saved property.

If the location has not already been provided, the assistant should naturally ask something like:

**“What is the address or location where the service is needed?”**

The entered address/location should become part of that specific request.

If the user already mentioned the address earlier in the conversation, the assistant should recognize it and not ask again.

If the user happens to have saved properties, they can still be allowed to select one, but a saved property should NOT be required to create a Public Job.

---

# 5. Conversational Request Creation

I want creating a service request to feel like a conversation instead of a traditional long form.

The customer should be able to say something naturally such as:

“The AC in the master bedroom is blowing air but it is not cooling.”

The assistant should understand the information provided and ask only useful follow-up questions.

Possible questions may include:

- Which room or area is affected?
- When did the problem start?
- Is the issue urgent?
- Is the equipment completely not working or partially working?
- Is there anything else the provider should know?
- What is the service location? (Public only when missing)

Questions should depend on the service category and what information has already been provided.

Do NOT force every request through the exact same set of questions.

Do NOT repeatedly ask for information already given.

---

# 6. Automatically Detect / Suggest the Category

Based on the conversation, Hasi should automatically detect or suggest the most appropriate service category.

Example:

Customer says:

“The bedroom AC is not cooling.”

The system may suggest:

**Air Conditioning**

If the system is uncertain, it can ask the customer to confirm the category.

Do not silently choose an unrelated category.

---

# 7. Photos and Videos Uploaded in the Request Chat

If the customer uploads photos or videos while creating the request, those files should automatically become attachments to that request.

They must appear in:

- Final request review
- Customer request details
- Provider request details
- Admin request details

Important:

Only attach files uploaded as part of the current request conversation.

Do not attach media from old jobs, unrelated chats, or previous conversations.

The customer should not need to upload the same photo twice.

---

# 8. Automatically Build the Structured Request

Once the assistant has enough information, it should automatically turn the conversation into a structured service request.

The customer should NOT be sent to another large form and forced to type everything again.

Automatically prepare:

- **Title**
- **Service Category**
- **Property / Address**
- **Description / Problem Summary**
- **Room / Area**, when relevant
- **Timing / Urgency**, when relevant
- **Photos / Videos**
- **Other useful details collected in the conversation**
- **Request Type: Hasi Direct or Public**

Example:

Customer says:

“The master bedroom AC is blowing air but not cooling. It started today.”

Selected saved property:

Bakval 7B

Hasi could prepare:

**Title:** Master Bedroom AC Not Cooling  
**Category:** Air Conditioning  
**Property:** Bakval 7B  
**Description:** The master bedroom AC is blowing air but is not cooling. The issue started today.

The assistant may clean up grammar and organize the information, but it must NOT invent facts that the customer never provided.

---

# 9. Final Review Before Submission

This is required for both Hasi Direct and Public Jobs.

The assistant should NEVER immediately submit a request after gathering the information.

Before submission, show a clear **Review Your Request** screen/card.

Display:

- Request Type
- Title
- Category
- Property / Address
- Description
- Room / Area if applicable
- Timing / Urgency if applicable
- Photos / Videos
- Any other relevant information

At the bottom, show:

- **Edit Request**
- **Confirm & Submit**

If the customer chooses **Edit Request**, allow them to correct the information before submission.

Only create the job after they click **Confirm & Submit**.

---

# 10. Editing the Final Review

When the customer chooses **Edit Request**, they should not have to restart the conversation.

Allow them to edit individual information such as:

- Title
- Description
- Category
- Property/address
- Timing
- Attached media

After editing, return them to the final review screen.

---

# 11. Submission Routing

After the customer confirms the request, route it according to the request type.

## Hasi Direct

Send the request only to the specific provider selected by the customer.

Do not publish it in Public Jobs.

## Public Job

Publish the request to eligible providers in the correct category/service area.

Do not automatically assign it to anyone.

---

# PROVIDER DASHBOARD

# 12. Separate Hasi Direct From Public Jobs

Currently Hasi Direct is mixed together with the Public Jobs tabs on the provider side.

I do NOT want Hasi Direct treated as just another Public Job filter/tab.

Hasi Direct should have its own dedicated main section/category on the provider dashboard.

Suggested provider navigation:

- **Hasi Direct**
- **Public Jobs**
- **My Jobs**
- **Completed**

If there are other existing provider sections that are still needed, keep them, but Hasi Direct must remain clearly separate from Public Jobs.

---

# 13. Hasi Direct Badge / New Request Counter

New Direct requests should be more noticeable because the customer specifically selected that provider.

For example:

**Hasi Direct (2)**

or a visible notification badge.

The provider should immediately understand that these are direct customer requests and not public opportunities.

---

# 14. Hasi Direct Request Details

When the provider opens a Hasi Direct request, show all relevant request information together.

Include:

- Job title
- Service category
- Saved property / service location
- Description
- Room/area if relevant
- Photos/videos
- Requested timing/urgency
- Customer information allowed by the platform
- Price/labor information when applicable
- Current request/job status

Keep the existing Hasi Direct pricing and quotation functionality unless it conflicts with this new flow.

The Direct request page should feel clean and complete.

---

# 15. Public Jobs – Improve the Interested System

For Public Jobs, the current **Interested** system needs to be improved.

When a provider clicks **Interested**, the customer's request should clearly record and display that provider as interested.

The customer should be able to see something like:

**3 Providers Interested**

They should then be able to open the interested provider list and review the providers before deciding who to work with.

Do NOT automatically assign the job when a provider clicks Interested.

---

# 16. Provider Interest + Optional Price Estimate

When a provider clicks **Interested** on a Public Job, allow them to optionally include an initial price estimate and short message.

Example:

**I'm Interested**

Optional fields:

**Estimated Labor Price: AWG ___**

**Message: ___**

The estimated price should be clearly labeled as an **estimate** and should not automatically become a final quotation.

The provider should also be allowed to show interest without entering a price if they need more information first.

Keep the existing official quotation system for situations where a proper quotation is needed.

---

# 17. Customer Can Review Interested Providers

On the customer side of a Public Job, show the providers who expressed interest.

The customer should be able to review useful provider information such as:

- Provider/business name
- Profile photo/logo
- Service category
- Rating/reviews if available
- Initial estimated price if submitted
- Provider message
- Other existing profile information that helps the customer decide

The customer should then be able to choose which provider they want to continue with.

---

# 18. Public Job Provider Selection

Once the customer selects a provider, use the existing Hasi chat system so they can continue discussing the job.

Public Job flow should be:

**Customer creates request → Request becomes Public Job → Eligible providers see it → Provider clicks Interested → Provider optionally sends estimate/message → Customer sees interested providers → Customer selects provider → Chat opens/continues → Quotation or pricing agreement if needed → Job proceeds**

Do not automatically select the first interested provider.

---

# 19. Direct Request Flow

The Hasi Direct flow should be:

**Customer chooses provider → Customer selects/confirms saved property → Customer explains issue → Assistant gathers missing details → Media is attached → Hasi prepares request → Customer reviews → Customer confirms → Request appears in provider's Hasi Direct section → Provider responds/quotes/chats using existing Direct functionality**

---

# 20. Public Request Flow

The Public Job flow should be:

**Customer explains issue → Assistant gathers missing details including service address/location when needed → Media is attached → Hasi prepares request → Customer reviews → Customer confirms → Request becomes Public Job → Providers show interest → Customer chooses provider → Chat/quotation process continues**

---

# 21. Important Difference Between Direct and Public Property Handling

Please make sure this distinction is built into the logic.

### Hasi Direct
Prefer using the customer's **saved property**.

The customer should select or confirm the property instead of repeatedly entering the address.

### Public Job
A saved property is **not required**.

The assistant should collect an address/location for that individual request if one is not already provided.

This is important because a Public request may come from a guest, tenant, homeowner, or another person who does not have a property saved in Hasi.

---

# 22. Keep Existing Chat Functionality

Do not remove the existing chat system.

The request assistant is for helping create the service request.

After a provider is involved, the existing customer/provider chat should continue to be used for communication.

The request creation assistant and the provider/customer job chat are related but should not be confused as the same conversation state.

---

# 23. Preserve Existing Working Features

Please do not remove or break existing working features unless something directly conflicts with this updated flow.

This includes, where applicable:

- Authentication/accounts
- Customer profiles
- Provider profiles
- Saved properties
- Provider services/categories
- Existing chat
- Quotations
- Pricing/labor functionality
- Notifications
- Job statuses
- Admin tools
- Existing uploaded media handling
- Existing provider/customer history

Reuse the existing database models and components where practical instead of duplicating functionality.

---

# 24. Main UX Goal

The customer experience should feel simple.

A person should be able to:

**Explain the problem naturally → answer only a few missing questions → upload photos/videos → review the automatically prepared request → confirm it**

For a Direct customer with a saved property, it should be even faster because Hasi already knows the property.

For a Public request, Hasi should gather the address/location as part of the conversation without forcing the user to create a saved property.

On the provider side:

- **Hasi Direct must have its own dedicated section**
- **Public Jobs must remain separate**
- The **Interested** system must clearly show customers which providers are interested
- Providers can optionally give an initial price estimate
- The customer chooses which provider to continue with
- Existing chat and quotation tools continue after selection

Please implement this into the existing Hasi Aruba application while keeping the current visual style and working features intact.
