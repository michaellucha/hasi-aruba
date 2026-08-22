---
name: Provider property verification
description: Privacy and correction rules for provider-created Hasi Direct jobs with saved or unresolved properties.
---

Providers must never receive a browsable property directory. Match saved properties server-side from provider-entered text and return only a short, relevant set of suggestions.

An unmatched provider-entered property name is still valid for a Hasi Direct job. Store it as the assignment's displayed property name without a saved-property link, then clearly mark it for administrator verification. When an administrator selects the correct saved property, update both the link and displayed property name while retaining the original entry in the assignment audit history.

**Why:** Providers need to report work at newly named or outside-reported locations without exposing an organization's complete property directory or forcing them to wait for a setup step.

**How to apply:** Use this rule for provider Direct creation and Hasi Assist drafts. Keep organization authorization checks server-side, never turn these jobs into public marketplace work, and leave full property browsing available only to authorized administrators.