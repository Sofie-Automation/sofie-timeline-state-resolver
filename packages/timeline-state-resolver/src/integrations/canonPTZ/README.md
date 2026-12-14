# Canon PTZ integration

Controls Canon PTZ cameras over the **XC control protocol**, Canon's sessionless HTTP API (spec: Canon BPE-7216-011). Section numbers such as §3.1 in the code refer to that document.

**Supported today:** recalling in-camera presets, either from the timeline or through an action.

---

## Configuration

Device options (`CanonPTZOptions`):

| Option                  | Type    | Required | Notes                                                                                     |
| ----------------------- | ------- | -------- | ----------------------------------------------------------------------------------------- |
| `host`                  | string  | yes      | Camera IP or hostname                                                                     |
| `port`                  | integer | yes      | Usually `80` (HTTP) or `443` (HTTPS)                                                      |
| `https`                 | boolean | no       | Default `false`                                                                           |
| `username` / `password` | string  | no       | HTTP **Basic** auth only (Digest isn't implemented). **Not yet tested against a camera.** |
| `allowInsecureAuth`     | boolean | no       | Default `false`. Must be `true` to use `username` without `https` (see below)             |

> **Authentication:** The XC protocol supports both HTTP Basic and Digest authentication. This integration implements **Basic only**: when a `username` is set, every request carries a fixed `Authorization: Basic <base64(username:password)>` header.
>
> Basic credentials are only base64-encoded, so over plain HTTP anyone on the network can read them. If `username` is set while `https` is `false`, the device **fails to initialise** unless `allowInsecureAuth: true` is set. Only enable it on a trusted, isolated network.

```ts
devices: {
	canon0: {
		type: DeviceType.CANON_PTZ,
		options: { host: '192.168.0.10', port: 80 },
	},
}
```

## Mappings and timeline

There is one mapping type, `MappingCanonPTZType.PresetMem`, which takes no extra options.

```ts
mappings: {
	canon_preset: literal<Mapping<SomeMappingCanonPTZ>>({
		device: DeviceType.CANON_PTZ,
		deviceId: 'canon0',
		options: { mappingType: MappingCanonPTZType.PresetMem },
	}),
}

// Timeline object on that layer:
content: {
	deviceType: DeviceType.CANON_PTZ,
	type: TimelineContentTypeCanonPtz.PRESET,
	preset: 3,
}
```

**Behaviour:**

- **A preset is recalled when its value changes.** A different timeline object with the same preset number doesn't recall it again.
- **When the preset object ends, nothing is sent.** The camera stays where it is, because there is no "unset preset" command.
- **If several preset objects are active on different Canon layers, the last one in the resolved state wins.**
- **Preset numbers are validated before sending:** they must be integers from 1 to the camera's preset count (`p.count`). If the camera doesn't report a count, 100 is assumed. An invalid preset is reported through `commandError` and isn't sent.

## Actions

| Action         | Payload                    | Result                                                                   |
| -------------- | -------------------------- | ------------------------------------------------------------------------ |
| `recallPreset` | `{ presetNumber: number }` | `Ok`, or `Error` with the reason (e.g. out of range, camera unreachable) |

## Connection and status

- **Probe:** the device checks the camera's standby state (`f.standby`) every **10s**.
- **Capabilities:** while the camera is not connected, every probe first reloads its capabilities (`s.hardware`, `s.firmware`, `s.protocol`, `p.count`), in case it was swapped or updated. Commands sent during that reload wait for it, so they aren't validated against empty capabilities.
- **Connected** means the camera is reachable and not in standby. Otherwise the status is `BAD` with the code `DEVICE_CANON_PTZ_NOT_CONNECTED`, whose message blueprints can override through `deviceStatusMessages`.
- **Logging:** a dropped connection logs **one warning with the reason** (network error, standby, Livescope error), and a restored one logs one info line. The warning is only logged when a connected camera drops: if the camera is unreachable or in standby from startup, no warning is logged (the status is still `BAD`). In addition, every failed HTTP request (network error or HTTP error status) is logged as an error (`Error in XcHttpTransport`), the same as the Panasonic integration. While the camera is unreachable, this means an error every probe interval (10s). Livescope (protocol) errors aren't logged this way; they're returned to the caller only.
- **Request order:** the protocol doesn't support pipelining (§3.1.3.2), so requests are queued and sent one at a time. Each request times out after **5s**. Terminating the device aborts in-flight requests.

## Limitations

- Preset recall is the only feature. Pan/tilt, zoom, focus and preset speed aren't implemented yet.
- One camera per device. The protocol fixes the camera number at 1 (`c.1`).
- Authentication: only HTTP Basic is implemented, although the XC protocol also supports Digest.
- **No re-send after reconnect.** If a preset change is sent while the camera is offline, the command fails (reported through `commandError`), but TSR still records the new preset as the device state. When the camera comes back, the diff sees no change, so the camera stays on the old preset until the timeline changes it again.

---

## Code structure

```
canonPTZ/
  index.ts  state.ts  diff.ts  messages.ts     TSR adapter: the only code that imports TSR types/API
  camera/                                      Canon camera library, no TSR types/API imports
    client.ts            CanonPtzClient: connection tracking, capability cache, validate-then-send
    commands/            one file per command family
      command.ts         Command<TRes> contract
      capabilities.ts    CanonPtzCapabilities, CapabilitiesQuery
      power.ts           PowerMode, PowerModeQuery
      preset.ts          RecallPresetCommand, validatePresetNumber
    protocol/            XC wire format; knows nothing about commands or the client
      types.ts           XcRequest, XcResponse, XcParams, XcEndpoint
      requests.ts        info(), control(), encodeParams()
      responses.ts       parseXcResponse(), toInt()
      errors.ts          XcError, LivescopeStatus
      transport.ts       XcTransport interface
      httpTransport.ts   XcHttpTransport
  __tests__/             one spec per unit
```

**The flow, from timeline to camera:**

```
timeline state ─► state.ts (convertStateToPtz) ─► CanonPtzState
CanonPtzState diff ─► diff.ts (diffStates) ─► CanonPtzCommand[]
index.ts (sendCommand) ─► camera/client.ts ─► command.validate(capabilities) ─► transport.send()
```

**Rules:**

- **Dependencies point one way:** `index.ts → camera/client.ts → camera/commands/ → camera/protocol/`. Nothing in `protocol/` imports from `commands/` or the client.
- **Nothing in `camera/` imports the TSR types or API** (`timeline-state-resolver-types`, `timeline-state-resolver-api`). The only import from outside `canonPTZ/` is the `noop` helper from `src/lib.ts`. The adapter maps `CanonPTZOptions` to the transport config and passes the transport into the client (`new CanonPtzClient(XcHttpTransport.fromConfig(options))`).
- **Code outside a folder imports only that folder's `index.ts`.** Files inside a folder import each other directly.
- **How failures are reported.** Commands reject to their caller (`commandError` or the action result). Background probe failures become a `connectionChanged(false, reason)` event. The transport also emits `error` for every failed HTTP request, and the device logs it (matching Panasonic).
- **`any` is banned in this folder.** The package compiles with `noImplicitAny: false`, so `eslint.config.mjs` enables the `@typescript-eslint/no-unsafe-*` rules for `canonPTZ/**`.

## Adding a command

Example: a preset speed command.

1. **Protocol command:** add `camera/commands/<family>.ts` with a class implementing `Command<TRes>`:
   - `serialize()` builds the request with `info()` / `control()`;
   - `deserializeResponse()` reads the result;
   - `validate(capabilities)` checks values, if there are any.

   Re-export it from `camera/commands/index.ts`. If it needs camera ranges, add them to `CanonPtzCapabilities` and `CapabilitiesQuery`.

2. **Timeline type** (in `timeline-state-resolver-types`): add the content type to `TimelineContentTypeCanonPtz`, plus a content interface (also added to `TimelineContentCanonPtzAny`), and a mapping type in `$schemas/mappings.json`. Then regenerate the types with `yarn generate-schema-types` in `packages/timeline-state-resolver`.
3. **State:** add the key to `CanonPtzState`, and fill it in `convertStateToPtz`.
4. **Diff:** add the new command to the `CanonPtzCommand` type and an entry in `STATE_COMMANDS`. The compiler requires both. If the order of commands matters (for example a speed must be set before the preset recall that uses it), sort the commands in `diffStates` before returning them.
5. **Send:** add an `else if` branch for the new type in `sendCommand` (`index.ts`). `assertNever` in the final `else` makes a missing branch a compile error.
6. **Tests:** add cases to `commands.spec.ts`, `state.spec.ts` and `diff.spec.ts`.

## Tests

```sh
cd packages/timeline-state-resolver
npx jest src/integrations/canonPTZ
npx eslint src/integrations/canonPTZ
```

| Spec                                     | Covers                                                                                                |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `state.spec.ts`                          | Timeline → state: mapping filters, which object wins on conflicts                                     |
| `diff.spec.ts`                           | State diff → commands: value-only comparison, a removed preset sends nothing                          |
| `commands.spec.ts`                       | Serialize, deserialize and validate for each command                                                  |
| `client.spec.ts`                         | Client with a fake transport: connection transitions, validation before sending, errors reported once |
| `requests.spec.ts` / `responses.spec.ts` | Request building, query encoding, response parsing                                                    |
| `httpTransport.spec.ts`                  | `XcHttpTransport` with a stubbed `fetch`: Livescope status 0 resolves, a missing header rejects       |

Not yet covered: `XcHttpTransport` HTTP and network errors, timeouts, request queueing and authentication, and `CanonPtzDevice` wiring with a fake client.
