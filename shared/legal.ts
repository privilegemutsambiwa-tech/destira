// The legal agreement members make, in one place: the version of the terms and
// privacy policy they agreed to, and who runs Destira.
//
// Zimbabwe's Cyber and Data Protection Act [Chapter 12:07] asks for written
// consent before "sensitive" data (faith, health, who someone wants to date)
// is processed, and for the controller to be able to show it. So agreeing is
// recorded with its date and version (server/legal-consent.ts).

/** Raise this when the terms or privacy policy change in a way members must
 *  agree to again. Everyone is then asked once, the next time they open the app. */
export const LEGAL_VERSION = "2026-12-24";
/** How the date is shown on the pages themselves. */
export const LEGAL_UPDATED = "24 December 2026";

/**
 * Who runs Destira. The Consumer Protection Act [Chapter 14:44], section 52,
 * asks a business selling online to show its full name and legal status,
 * physical address and phone number, and a company its registration number and
 * office bearers. Anything still null isn't shown: fill it in once the
 * company is registered.
 */
export const OPERATOR: {
  tradingName: string;
  legalName: string | null;
  registrationNumber: string | null;
  officeBearers: string | null;
  address: string | null;
  phone: string | null;
  dataProtectionOfficer: string | null;
  potrazLicence: string | null;
  email: string;
  city: string;
} = {
  tradingName: "Destira",
  legalName: null,
  registrationNumber: null,
  officeBearers: null,
  address: null,
  phone: null,
  dataProtectionOfficer: null,
  potrazLicence: null,
  email: "support@destira.date",
  city: "Harare, Zimbabwe",
};

/** Consumer Protection Act, section 53: cancel an online purchase within this
 *  many days, for any reason, and be refunded within REFUND_WITHIN_DAYS. */
export const COOLING_OFF_DAYS = 7;
export const REFUND_WITHIN_DAYS = 14;

/** What a member can say yes or no to, each kept as its own record. */
export type ConsentKind = "terms" | "sensitive" | "ads";

export interface LegalConsentState {
  version: string;
  /** Agreed to this version of the terms, and to the use of sensitive details. */
  upToDate: boolean;
  /** Lets us tell Meta that they joined or paid (server/meta-capi.ts). */
  ads: boolean;
}

/** The visitor's answer about ad measurement: "yes" or "no". No cookie: not asked yet. */
export const ADS_COOKIE = "destira_ads";
