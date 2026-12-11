# Video provider evaluation and local verification

## Provider decision

| Candidate | Integration and operating implications |
| --- | --- |
| LiveKit | Apache-2.0 server, Flutter client and Node server SDK. Self-hosting gives the project control over room access and media location. Infrastructure, bandwidth, monitoring and on-call coverage carry operational cost. Selected for development. [Server and license](https://github.com/livekit/livekit) · [Flutter SDK](https://github.com/livekit/client-sdk-flutter) |
| Agora | The Flutter SDK integrates with the managed RTC service. A deployment would require an account, credential management, a usage estimate and a review of service terms and data handling. [Flutter SDK](https://github.com/AgoraIO-Extensions/Agora-Flutter-SDK) · [Managed pricing](https://www.agora.io/en/pricing/) |
| Jitsi | The Apache-2.0 meeting stack supports self-hosting and provides an embedded Flutter meeting experience. Its deployment and meeting UI integration would require separate evaluation for the existing client design. [Project and license](https://github.com/jitsi/jitsi-meet) · [Flutter SDK](https://jitsi.github.io/handbook/docs/dev-guide/dev-guide-flutter-sdk/) |

PEND-04 remains open for production. Hosting region, contracts, access monitoring, TLS, TURN, network resilience, device compatibility and operating costs need deployment-specific review. The local test establishes a working WebRTC media path on one host. [LiveKit deployment requirements](https://docs.livekit.io/transport/self-hosting/deployment/)

## Architecture and configuration

Nest injects VideoProviderPort. LiveKitProvider provisions a two-person room, signs participant-specific grants, verifies provider events and deletes expired rooms. Tests can inject a deterministic adapter. Missing LiveKit credentials or an unsupported provider produces 503 on video access. Clinic operations continue.

Use a private room-control endpoint for LIVEKIT_API_URL and the restricted signaling gateway for LIVEKIT_WS_URL. Supply LIVEKIT_API_KEY and LIVEKIT_API_SECRET only to trusted services. The optional docker-compose.video.yml runs digest-pinned SFU and gateway containers. The verified server was LiveKit 1.14.0 with the Node server SDK 2.20.2. Its default ports are loopback-only. The nginx template forwards only an authorized /rtc upgrade, passes the checked credential upstream and disables access logging. The raw SFU signaling/control listener is an administrative interface. Production ingress must prevent clients reaching it directly.

## Two-client media verification

From the repository root with the isolated test services running, use Python with the `livekit==1.3.0` RTC package. Set `MEDIA_TEST_PYTHON` to that interpreter, build the Nest API, then run:

```sh
npm run build
node --env-file=.env scripts/verify-consultation-media.cjs
```

The command uses temporary server keys, starts a separate Compose project and test API, creates a synthetic paid visit and signs in two participants through the application's session service. It obtains credentials through the authorized HTTP endpoint. Two Python clients publish generated audio and video. Success requires each to decode the other participant's non-silent audio and video frames. It also checks signed attendance, single-use admission and termination. The harness removes its own fixtures and containers. Reserve ports 17980–17984 for the run.

Flutter integration is supported by the provider SDK. The verified clients for this release were headless Python clients. Production mobile networks, TURN fallback and physical-device calls require separate acceptance.
