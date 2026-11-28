/**
 * Clerk appearance, shared by the account pages.
 *
 * Clerk renders its own components, and left alone they would look like a
 * different product bolted onto this site. These variables pull it into the
 * Tenvik palette: the same bone surfaces, the same hairline borders, the
 * same single viridian accent.
 */
export const clerkAppearance = {
  options: {
    unsafe_disableDevelopmentModeWarnings: true,
  },
  variables: {
    colorPrimary: "#1F6F5C",
    colorBackground: "#FFFFFF",
    colorText: "#0C1013",
    colorTextSecondary: "#5A6470",
    colorTextSecondaryAlpha: "#5A6470",
    colorInputBackground: "#F7F5F0",
    colorInputText: "#0C1013",
    colorNeutral: "#8A8F98",
    borderRadius: "12px",
    fontFamily: "Outfit, ui-sans-serif, system-ui, sans-serif",
  },
  elements: {
    cardBox: "rounded-card border border-hair shadow-card",
    card: "p-0",
    headerTitle: "font-sans text-[28px] text-ink",
    headerSubtitle: "text-ink-muted",
    formButtonPrimary:
      "bg-viridian text-white hover:bg-viridian-dark rounded-panel h-10 text-sm font-medium",
    formButtonSecondary:
      "border border-hair text-ink hover:bg-bone rounded-panel h-10 text-sm font-medium",
    socialButtonsBlockButton:
      "border border-hair text-ink hover:bg-bone rounded-panel h-10 text-sm font-medium",
    formFieldInput:
      "border-hair bg-bone rounded-panel h-10 text-ink focus:border-viridian",
    formFieldLabel: "text-ink-muted",
    identityPreviewText: "text-ink",
    profileSectionPrimaryButton:
      "bg-viridian text-white hover:bg-viridian-dark rounded-panel text-sm font-medium",
    badge: "bg-viridian-wash text-viridian",
    footer: "hidden",
    footerPages: "hidden",
    developmentMode: "hidden",
  },
};
