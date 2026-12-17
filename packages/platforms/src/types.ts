import type { Format, GatewayId, PlatformId, Privacy } from "./catalog.ts";

export interface Tokens {
  accessToken: string;
  refreshToken?: string;
  /** Empty when it doesn't expire. */
  expiresAt?: Date;
}

/** An account posts can go to. */
export interface FoundAccount {
  platform: PlatformId;
  externalId: string;
  name: string;
  /** Some platforms give each account a key of its own. */
  token?: string;
  details?: Record<string, string>;
}

/** Who connected, and what they can post to. */
export interface Identity {
  id: string;
  name: string;
  accounts: FoundAccount[];
}

/**
 * How far a post has come. It's saved after each step, so a post that was
 * interrupted continues where it stopped instead of going out twice.
 */
export type Progress = Record<string, string | boolean>;

export interface PublishJob {
  platform: PlatformId;
  accountId: string;
  details: Record<string, string>;
  token: string;
  /** Exactly the text the user approved. */
  text: string;
  title: string;
  media: {
    format: Format;
    bytes: Uint8Array<ArrayBuffer>;
    /** The words on the card, for people who can't see it. */
    alt: string;
    /** Where a platform can fetch the file. Null when this server isn't public. */
    publicUrl: string | null;
  };
  privacy: Privacy;
  progress: Progress;
  /** Stores the progress, and updates `progress` above. */
  save: (progress: Progress) => Promise<void>;
  startedAt: Date;
  signal?: AbortSignal;
}

export type PublishResult = { done: true; id: string; url: string | null } | { done: false; waitMs: number };

export interface SignIn {
  url: (request: { state: string; challenge: string; redirectUri: string }) => string;
  exchange: (request: { code: string; verifier: string; redirectUri: string }) => Promise<Tokens>;
}

export interface Gateway {
  id: GatewayId;
  /** Missing when this server has no app registered with the platform. */
  signIn?: SignIn;
  /** The user pastes a key instead. Only for a person's own account. */
  acceptsKey: boolean;
  refresh?: (refreshToken: string) => Promise<Tokens>;
  identify: (accessToken: string) => Promise<Identity>;
  publish: (job: PublishJob) => Promise<PublishResult>;
}
