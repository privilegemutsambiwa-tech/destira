# Technology options and costs for 1-to-1 live random video matching (Destira, Zimbabwe/Africa first)

Research date: 2026-10-31. Several vendor pages (livekit.com, daily.co, docs.livekit.io) failed to resolve during this session (DNS errors), so some LiveKit and Daily figures come from third-party pricing trackers. They are flagged below. Check every price on the vendor's own page before committing.

Stack context: React web app in Capacitor 7 (Android WebView), Node/Express on Render Frankfurt, Postgres on Supabase eu-west-1.

## 1. P2P WebRTC + STUN/TURN vs SFU for 1:1 calls; how much traffic needs TURN; TURN providers

### Takeaway
For 1:1 calls, peer-to-peer plus a TURN fallback is the cheapest option. The most-cited industry figure is about 20% of calls needing TURN, but there is no reliable figure for African mobile CGNAT, and it is probably higher there. For a random-stranger app, privacy pushes toward relaying all media anyway, through TURN-only or an SFU, so that users never see each other's IP addresses. Cloudflare is far cheaper than other TURN providers ($0.05/GB, first 1,000 GB/month free), and it has PoPs in Harare and Johannesburg.

### Cited Findings
- Commonly quoted TURN share: vendors report "15–25% in our data, depending on vertical and geography", and roughly 1 in 5 calls (citing Chrome UMA). One analysis of an SFU dataset found only 4% used TURN. Old Callstats (2015–16) data said 22% of *failed* calls needed relay. Most of these sources are TURN vendors with an interest in higher numbers. — [Fora Soft TURN calculator](https://www.forasoft.com/learn/video-streaming/articles-streaming/turn-bandwidth-calculator); [fippo, "What kind of TURN server is being used?"](https://medium.com/@fippo/what-kind-of-turn-server-is-being-used-d67dbfc2ff5d); [discuss-webrtc thread](https://groups.google.com/g/discuss-webrtc/c/5d_EJwM6iJM); [No Jitter](https://www.nojitter.com/video-conferencing/know-where-to-turn-when-deploying-webrtc)
- Carrier-grade NATs used by mobile operators are described as almost always symmetric, which forces TURN relays. No source gave a percentage. — [ExpressTURN blog](https://www.expressturn.com/blog/webrtc-calls-fail-on-mobile-networks); [Metered: what is a TURN server](https://www.metered.ca/blog/what-is-a-turn-server/)
- **Cloudflare Realtime TURN + SFU:** $0.05 per GB of egress (Cloudflare to client). The first 1,000 GB per month is free and shared between SFU and TURN. Ingress and publishing are free. TURN↔SFU traffic is not billed twice. — [Cloudflare Realtime pricing](https://developers.cloudflare.com/realtime/sfu/pricing/); [Cloudflare TURN FAQ](https://developers.cloudflare.com/calls/turn/faq)
- Cloudflare lists Harare (HRE), Johannesburg (JNB), Lagos (LOS) and Nairobi (NBO) as operational locations. The status page also lists a "Realtime TURN Service". It does not say which PoPs serve TURN. — [Cloudflare status](https://www.cloudflarestatus.com); Cape Town (2017) and Lagos (2018) data centres: [Cloudflare press release](https://www.businesswire.com/news/home/20210913005228/en/Cloudflare-Grows-its-Network-By-25-Percent-to-Speed-Up-and-Secure-the-Internet)
- **Twilio Network Traversal Service:** STUN is free. TURN costs $0.40/GB in US and Europe (Germany), $0.60/GB in Asia, and $0.80/GB in Sydney and São Paulo. No African region is listed. — [Twilio NTS pricing](https://www.twilio.com/en-us/stun-turn/pricing)
- **Metered.ca:** server locations are Toronto, Miami, San Francisco, London, Frankfurt, Bangalore, Sydney, Singapore and São Paulo, with **no African location**. Its page says the free plan is 5 GB/month, but a third-party listing says 50 GB, so the free allowance is unclear. Third-party listings give paid plans of Growth $99/mo (150 GB, $0.40/GB overage), Business $199 (500 GB, $0.20/GB) and Enterprise $499 (2 TB, $0.10/GB). Metered bills both ingress and egress. — [Metered STUN/TURN](https://www.metered.ca/stun-turn); [Metered pricing](https://metered.ca/pricing); [Capterra](https://www.capterra.com/p/10050321/Metered-TURN/)
- Turnix TURN: overage of $0.07–$0.30/GB depending on plan (its own docs, unverified). — [turnix.io](https://turnix.io/)

### Inferences
- Zimbabwe users are mostly on Econet, NetOne and Telecel mobile data behind CGNAT. Plan for a TURN share well above 20% (estimate 30–50%) until it is measured. Measure it by logging the selected candidate-pair type (`relay` vs `srflx`/`host`) from `RTCPeerConnection.getStats()` in production.
- **Privacy argument (important for random dating video):** plain P2P exposes each user's public IP to a stranger. Setting `iceTransportPolicy: 'relay'` (always TURN) or using an SFU hides IPs, but then 100% of media goes through a relay. On Cloudflare that costs the same per GB as their SFU.
- A self-hosted coturn server would need an African VPS for good latency, for example AWS af-south-1 Cape Town or a Johannesburg host. Render (Frankfurt) cannot run coturn well: it needs UDP port ranges, and Frankfurt adds roughly 150–200 ms of round-trip for Harare↔Harare relays. Cloudflare's free 1,000 GB likely beats self-hosting until traffic is well beyond the tens of thousands of call-minutes per day.
- An SFU adds server-side hooks (recording snapshots for moderation, kicking users, server-side quality control) that P2P lacks.

### Gaps
- No published TURN-relay percentage for African mobile networks.
- Xirsys pricing and locations were not found.
- Cloudflare does not publish which PoPs terminate TURN or SFU sessions. It markets anycast, but I could not confirm in a primary doc that Harare specifically handles Realtime traffic.
- AWS af-south-1 egress price for a coturn cost estimate was not retrieved.

## 2. Managed providers: price, free tier, African presence, low-bandwidth features, Android support

### Takeaway
On list price for 1:1 video, the cheapest options are LiveKit Cloud (bundled minutes plus about $0.0005/participant-minute overage, third-party figures), Cloudflare Realtime (pure bandwidth at $0.05/GB) and Stream (SD $0.75 per 1,000 participant-minutes). Agora, Daily, 100ms and Vonage all cost about $4 per 1,000 participant-minutes for HD. Only Cloudflare (Harare, JNB, Lagos, Nairobi PoPs) and LiveKit (Johannesburg region) showed confirmed African media infrastructure in this research. Twilio Video has **not** been sunset; Twilio reversed the decision.

### Cited Findings
**LiveKit Cloud.** Pricing is from third-party trackers because livekit.com was unreachable.
- Plans: Build $0, Ship $50/mo with 150,000 WebRTC participant-minutes, Scale $500/mo with 1.5M participant-minutes. Overage is $0.0005/participant-minute (Ship) and $0.0004 (Scale). Bandwidth figures conflict: one source says Build includes 250 GB at $0.12/GB and Scale 3 TB with $0.10/GB overage, another says Build has 50 GB. The Ship bandwidth allowance was not confirmed. — [superdupr LiveKit pricing 2026](https://superdupr.com/blog/livekit-pricing); [TRTC blog LiveKit pricing 2026](https://trtc.io/blog/details/livekit-pricing-2026); [usagepricing.com LiveKit](https://usagepricing.com/blueprint/livekit)
- LiveKit's regions documentation (updated 2026-10-22) lists **Johannesburg, South Africa (`za`)**. The default `*.livekit.cloud` endpoint routes to the nearest cluster. Static IPs are not offered for South Africa. Region pinning must be requested through support. — [LiveKit regions & endpoints](https://docs.livekit.io/deploy/admin/regions/endpoints); [LiveKit region pinning](https://docs.livekit.io/deploy/admin/regions/region-pinning.md)
- LiveKit's media server is open source and can be self-hosted, for example on a Johannesburg or Cape Town VM. — [pkgpulse comparison](https://www.pkgpulse.com/guides/livekit-vs-agora-vs-100ms-real-time-video-audio-sdks-2026)

**Agora**
- Free: 10,000 standard minutes per month. List prices per 1,000 minutes: Audio $0.99, Video HD $3.99, Full HD $8.99, 2K $15.99. The tier depends on the aggregate resolution a user *subscribes* to. — [Agora pricing docs](https://docs.agora.io/en/video-calling/overview/pricing); marketing page says "from $0.59 per 1,000 minutes": [Agora pricing](https://www.agora.io/en/pricing/)

**Daily.** Official page unreachable; figures are corroborated by several trackers.
- $0.004 per participant-minute after 10,000 free per month. Audio-only reportedly $0.00099. Automatic volume discounts reportedly go down to $0.0015 at 50M+ minutes per month. — [Daily pricing page](https://www.daily.co/pricing/video-sdk/); [Daily blog: new pricing](https://www.daily.co/blog/announcing-our-new-pricing/); [frontdeskreview Daily](https://frontdeskreview.com/software/video-api/daily/)

**100ms**
- Conferencing $0.004/participant-minute with 10,000 free per month; audio-only gets 75% off. Recording $0.0135/min. Support plans: Developer is free or 5% of MRR; Premium is $1,500 or 5%. Regions are not listed on the pricing page. — [100ms pricing](https://www.100ms.live/pricing)

**Stream (getstream.io) Video**
- $100 of free usage each month on every account. Per 1,000 participant-minutes: audio $0.30, SD (≤480p) $0.75, HD $1.50, Full HD $3.00. Billing uses the highest quality a user publishes or receives. Noise cancellation is $0.30 per 1,000 minutes. Stream describes a global edge network but lists no cities. — [Stream video pricing](https://getstream.io/video/pricing/); [Stream pricing guide](https://getstream.io/video/docs/react/pricing-guide/)

**Cloudflare Realtime (formerly Calls)**
- Pure bandwidth billing at $0.05/GB egress, first 1,000 GB per month free. It is a low-level SFU: you build the signalling and room logic yourself. — [Cloudflare Realtime pricing](https://developers.cloudflare.com/realtime/sfu/pricing/)

**Vonage Video API**
- About $0.0041/participant-minute for sessions with up to 25 publishers. Other sources give $0.00395 and $0.00475, so the figures conflict. The official pricing page was not retrieved. — [Vonage support: participant pricing](https://api.support.vonage.com/hc/en-us/articles/6646227378204-How-does-participant-based-video-pricing-work); [frontdeskreview Vonage](https://frontdeskreview.com/software/video-api/vonage-video/)

**Twilio Video**
- Twilio planned to retire Video on 5 Dec 2026 but **reversed this on 21 Oct 2024**: "Twilio Video will remain a standalone product". It still ships updates, including Samsung Internet support (Apr 2026) and a Node.js Media SDK beta (Sep 2026). The twilio-video.js README still shows the old end-of-life warning. — [Twilio changelog: Video remains standalone](https://www.twilio.com/en-us/changelog/-twilio-video-will-remain-a-standalone-product); [Twilio Video changelog](https://www.twilio.com/en-us/changelog?products=video); [twilio-video.js](https://www.github.com/twilio/twilio-video.js)

### Inferences
- **Low-bandwidth features:** LiveKit, Agora, Daily, 100ms and Stream all expose simulcast or adaptive resolution and audio-only modes in their SDKs. This comes from general knowledge and was not verified per vendor in this session. For Zimbabwe mobile data, cap at 480p or 360p and fall back to audio-only. On Stream and Agora, pricing tiers are driven by resolution, so capping at SD directly cuts cost.
- **Android/Capacitor:** every provider here ships a JavaScript Web SDK that runs inside the Capacitor WebView through standard `getUserMedia`/WebRTC. Native Android SDKs exist for Agora, LiveKit, Daily, Stream, 100ms and Vonage, but using them would need a custom Capacitor plugin. Start with the web SDK.
- **Moderation hooks:** an SFU (LiveKit, Daily, Stream, Agora) can capture server-side frames or recordings and send them to an AI nudity classifier, and can kick users with a server API call. With P2P you must sample frames client-side and upload them.
- **African presence:** LiveKit (Johannesburg) and Cloudflare (Harare/JNB/Lagos/Nairobi) were the only confirmed ones. Agora's SD-RTN probably has African nodes, but I could not confirm that.

### Gaps
- ZEGOCLOUD pricing and regions were not found.
- I could not retrieve confirmed African regions for Agora, Daily, 100ms, Stream or Vonage. Ask their sales teams, or test latency from Harare.
- Nothing found for Cape Town, Lagos, Nairobi or Cairo specific to LiveKit.
- LiveKit's official pricing page was unreachable, so the bandwidth charges are uncertain.
- No primary documentation was found for vendor-built moderation features.

## 3. Cost model (500 / 5,000 / 50,000 call-minutes per day)

### Takeaway
At 50,000 call-minutes per day (3M participant-minutes per month), the per-minute vendors (Agora HD, Daily, 100ms) cost about $12k/month. Stream SD costs about $2.2k, LiveKit Scale about $3k, and Cloudflare Realtime about $1.1k. At 500 call-minutes per day, almost everything is free or under $100.

### Cited Findings
- Unit prices come from Section 2 sources: [Agora](https://docs.agora.io/en/video-calling/overview/pricing), [100ms](https://www.100ms.live/pricing), [Daily](https://www.daily.co/pricing/video-sdk/), [Stream](https://getstream.io/video/pricing/), [LiveKit (third-party)](https://superdupr.com/blog/livekit-pricing), [Cloudflare](https://developers.cloudflare.com/realtime/sfu/pricing/), [Twilio NTS](https://www.twilio.com/en-us/stun-turn/pricing)

### Inferences (my arithmetic; the assumptions are stated)
Assumptions:
- A 1:1 call has 2 participants, so participant-minutes (PM) = 2 × call-minutes.
- A month is 30 days.
- Video is capped near 480p–720p at about 1 Mbps, which is about 7.5 MB per received stream per minute.
- Each participant receives one stream, so egress GB ≈ PM × 7.5 MB.

| Volume | Call-min/day | PM/month | Egress GB/month |
|---|---|---|---|
| Small | 500 | 30,000 | ~225 |
| Medium | 5,000 | 300,000 | ~2,250 |
| Large | 50,000 | 3,000,000 | ~22,500 |

Estimated monthly cost (USD):

| Option | 500/day | 5,000/day | 50,000/day | Notes |
|---|---|---|---|---|
| Agora HD ($3.99/1k, 10k free) | ~$80 | ~$1,157 | ~$11,930 | Audio-only fallback is $0.99/1k |
| Daily / 100ms ($0.004, 10k free) | ~$80 | ~$1,160 | ~$11,960 | Daily's volume discounts would reduce the large figure |
| Stream SD ($0.75/1k, $100 credit) | $0 | ~$125 | ~$2,150 | At HD: $0 / ~$350 / ~$4,400 |
| LiveKit Cloud | $0–50 (Build/Ship) | ~$125 for minutes, plus bandwidth up to ~$240 if $0.12/GB applies beyond ~250 GB | Scale $500 + $600 overage + ~$1,950 bandwidth (if $0.10/GB beyond 3 TB) ≈ $3,050 | Bandwidth terms unverified |
| Cloudflare Realtime SFU ($0.05/GB, 1 TB free) | $0 | ~$63 | ~$1,075 | Plus your own signalling (existing Node server) |
| P2P + Cloudflare TURN (30% relayed) | $0 | $0 | ~$290 | Exposes peer IPs on non-relayed calls |
| P2P + Cloudflare TURN, relay-only (privacy) | $0 | ~$63 | ~$1,075 | Same as SFU |
| P2P + Twilio TURN (30% relayed, $0.40/GB) | ~$27 | ~$270 | ~$2,700 | No African TURN region |

- Bitrate is the main cost driver for bandwidth-billed options (Cloudflare, LiveKit bandwidth, TURN). Capping at 360p (~0.5 Mbps) roughly halves those figures.
- Recommended shortlist: (1) **LiveKit Cloud**: Johannesburg region, full SDK, moderation possible server-side, and a self-host option later. (2) **Cloudflare Realtime + TURN**: cheapest, Harare PoP, but you build more yourself. (3) **Stream Video**: cheap SD tier and a good React SDK. (4) **Agora**: mature low-bandwidth handling, but about 5× the price for HD.

### Gaps
- Real bitrate on Zimbabwe networks and real TURN share are unknown. Both change bandwidth-billed costs by about 2×.
- LiveKit Ship bandwidth allowance, and whether Daily's volume discounts start below 3M minutes per month.

## 4. Matchmaking and queue signalling design

### Takeaway
No authoritative sources were gathered for this question. The design below is engineering inference. A single Node process on Render with an in-memory queue, or Redis, matching on mutual preferences is enough well beyond 50k call-minutes per day. Postgres (Supabase, eu-west-1) should store results and reports, not sit in the hot matching path.

### Cited Findings
- No sourced findings. The research budget went to pricing and infrastructure.

### Inferences
- **Queue:** when a user taps "Go live", the client opens a WebSocket (reusing the existing server's socket layer) and sends `{gender, seeking, ageMin, ageMax, lat/lng or city, maxKm}`. Keep waiting users in memory, bucketed by `(gender, seeking)`, or in Redis sorted sets keyed by bucket with a join timestamp. Matching scans the compatible bucket for a candidate where both users' age and distance filters pass. The match must be mutual. Widen filters after N seconds of waiting, for example distance first.
- **Scale:** at 50k call-minutes per day with roughly 2-minute average "next" sessions, that is about 25k matches per day, or under 1 per second on average. One Node instance can handle this. Use Redis (Render Key Value or Upstash) only for multiple instances or restart resilience. A Supabase Postgres queue in Ireland adds round-trips of about 20–40 ms from Frankfurt per query (estimate), so keep it out of the matching loop.
- **Latency targets (suggested):** a match decision under 200 ms server-side, and under about 2–3 s from tapping "Next" to seeing remote video on African mobile. The server is in Frankfurt and users are in Harare, so each WebSocket round-trip costs roughly 150–200 ms. Minimise sequential round-trips.
- **Fast "Next":** keep the local camera track alive between matches. With an SFU (LiveKit), pre-issue the next room token with the match message and keep the connection warm. With P2P, pre-gather ICE or reuse a TURN allocation. Send the match plus room or token in a single message. Optionally pre-match the next candidate while the current call is running.
- **Safety:** blocklists and "already seen" sets (Redis set per user with a TTL) to avoid re-matching. A report button that ends the call and logs it to Postgres. Server-issued tokens that expire.

### Gaps
- No sourced latency benchmarks for Africa↔Frankfurt WebSocket round-trips or for match-to-media time in comparable apps.

## 5. Capacitor 7 / Android WebView gotchas

### Takeaway
Capacitor's own `BridgeWebChromeClient` already maps WebView camera and microphone requests to Android runtime permissions. `getUserMedia` works if the manifest declares the permissions. The main risks are background behaviour (WebView media stops when the app is backgrounded), older WebViews, and battery or data use.

### Cited Findings
- Capacitor's `BridgeWebChromeClient.onPermissionRequest` maps `VIDEO_CAPTURE` to `CAMERA` and `AUDIO_CAPTURE` to `RECORD_AUDIO` + `MODIFY_AUDIO_SETTINGS`. It launches the runtime permission request and grants the WebView request only if the user allows it, otherwise it calls `request.deny()`. — [Capacitor BridgeWebChromeClient.java](https://raw.githubusercontent.com/ionic-team/capacitor/main/android/capacitor/src/main/java/com/getcapacitor/BridgeWebChromeClient.java)
- Plain Android WebView blocks WebRTC media permission requests by default, so `onPermissionRequest` must grant them. Capacitor's client handles this. — [Google android-PermissionRequest sample](https://github.com/googlesamples/android-PermissionRequest); [volcengine article](https://www.volcengine.com/article/3221125)
- Declare `CAMERA`, `RECORD_AUDIO` and `MODIFY_AUDIO_SETTINGS` in AndroidManifest.xml. — [Hotwire Native Android PR #199](https://github.com/hotwired/hotwire-native-android/pull/199)
- `getUserMedia` may need a user gesture. In one case `mediaPlaybackRequiresUserGesture = false` fixed playback. — [b4x forum](https://www.b4x.com/android/forum/threads/webview-html5-getusermedia-not-work.108624/post-679039)
- On Android WebView, the Permissions API can report "prompt" even after the OS has denied access. Rely on `getUserMedia` errors instead. — [@marianmeres/mediaperms](https://jsr.io/@marianmeres/mediaperms)

### Inferences
- **Background:** when the app is backgrounded, the WebView is paused and Android restricts camera access for background apps. End or pause the call on `App` `pause` (from `@capacitor/app`) and re-queue on resume. A foreground service would be needed to keep audio running, and that is not worth it for random chat.
- **WebView version:** WebRTC quality depends on the Android System WebView (Chromium) version the user has installed. Older phones common in Zimbabwe may have outdated WebViews. Check `navigator.userAgent` and prompt users to update.
- **Battery and data:** encoding 720p is heavy on low-end devices. Capture at 480p or 360p, 15–24 fps, and offer an explicit "data saver" mode (audio-first, or low resolution).
- Keep the screen on during calls (a keep-awake plugin), and route audio to the speaker (WebView default behaviour varies).

### Gaps
- No official Capacitor docs page on WebRTC was found. Behaviour is inferred from source code.
- No data on WebView version distribution in Zimbabwe.
