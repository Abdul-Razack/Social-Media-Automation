/** Safe to use in the browser: names and choices only. */
export const PLATFORMS = [
  { id: "linkedin", name: "LinkedIn", formats: ["image", "video"] },
  { id: "instagram", name: "Instagram", formats: ["image", "video"] },
  { id: "facebook", name: "Facebook Page", formats: ["image", "video"] },
  { id: "youtube", name: "YouTube", formats: ["video"] },
] as const;

export type PlatformId = (typeof PLATFORMS)[number]["id"];
export type Format = "image" | "video";

/** How a user connects. One gateway can give access to several accounts. */
export const GATEWAYS = [
  {
    id: "linkedin",
    name: "LinkedIn",
    title: "LinkedIn",
    about: "Posts to your own LinkedIn profile. LinkedIn asks you to connect again every 60 days, and we remind you before then.",
    needs: "LinkedIn didn't give access to your profile. Connect again, and allow everything it asks.",
    /** LinkedIn gives apps like this no way to renew access, so the user connects again when it runs out. */
    renewedByHand: true,
  },
  {
    id: "buffer",
    name: "Buffer",
    title: "LinkedIn through Buffer",
    about: "LinkedIn posts go out through Buffer. Connect LinkedIn inside your Buffer account first.",
    needs: "Connect LinkedIn inside your Buffer account, then try again.",
    keyUrl: "https://publish.buffer.com/settings/api",
    keyHint: "Create it with these permissions: account:read, posts:read, posts:write, assets:read and assets:write.",
  },
  {
    id: "meta",
    name: "Facebook",
    title: "Facebook and Instagram",
    about: "Posts to your Facebook Pages, and to Instagram business or creator accounts linked to them.",
    needs: "You need a Facebook Page that you manage, and it has to be ticked when Facebook asks.",
  },
  {
    id: "google",
    name: "Google",
    title: "YouTube",
    about: "Uploads the short video of each post to your channel. Videos are marked as not made for kids.",
    needs: "This Google account has no YouTube channel yet.",
  },
] as const;

export type GatewayId = (typeof GATEWAYS)[number]["id"];
export const GATEWAY_IDS = GATEWAYS.map(({ id }) => id) as [GatewayId, ...GatewayId[]];

export const PRIVACY_LEVELS = [
  { id: "public", name: "Public" },
  { id: "unlisted", name: "Unlisted" },
  { id: "private", name: "Private" },
] as const;
export type Privacy = (typeof PRIVACY_LEVELS)[number]["id"];

export const findPlatform = (id: string) => PLATFORMS.find((platform) => platform.id === id);
export const findGateway = (id: string) => GATEWAYS.find((gateway) => gateway.id === id);
