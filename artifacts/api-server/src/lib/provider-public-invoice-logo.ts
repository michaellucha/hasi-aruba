interface PublicProviderLogoProfile {
  id: string;
  status: string;
  isHiddenFromDirectory: boolean;
}

export function getPublicInvoiceLogoUrl(
  profile: PublicProviderLogoProfile,
  objectPath: string | null | undefined,
): string | null {
  const isVisible = profile.status === "active" || profile.status === "active_paused";
  if (!isVisible || profile.isHiddenFromDirectory || !objectPath?.startsWith("/objects/")) {
    return null;
  }

  return `/api/providers/${profile.id}/invoice-logo`;
}