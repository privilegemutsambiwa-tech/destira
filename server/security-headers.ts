import helmet from "helmet";

// The headers browsers use to protect a page. The content policy is minimal:
// no plugins, no planted <base> tag that would send the page's own links
// elsewhere, and nobody else's site may frame ours. Where scripts may load
// from is not limited yet (Google sign-in, the ad pixel), and helmet refuses
// to start unless that choice is spelled out.
export const securityHeaders = () =>
  helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: helmet.contentSecurityPolicy.dangerouslyDisableDefaultSrc,
        objectSrc: ["'none'"], baseUri: ["'self'"], frameAncestors: ["'self'"],
      },
    },
    crossOriginEmbedderPolicy: false,
  });
