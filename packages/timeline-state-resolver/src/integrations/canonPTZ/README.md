# Canon PTZ integration

Controls Canon PTZ cameras over the **XC control protocol**, a sessionless HTTP API (Canon specification BPE-7216-011).

## Overview

| Functionality              | Status          |
| -------------------------- | --------------- |
| Timeline preset recall     | Implemented     |
| Action-based preset recall | Implemented     |
| Pan control                | Not implemented |
| Tilt control               | Not implemented |
| Zoom control               | Not implemented |
| Preset movement speed      | Not implemented |
| Camera position feedback   | Not implemented |

Limitations:
- A preset sent while the camera is offline is not re-sent when it reconnects. TSR records the new state even when the command fails.

## Architecture

```
Timeline object (presetMem)           Sofie action (recallPreset)
          │                                      │
          ▼                                      ▼
state.ts → diff.ts → sendCommand      CanonPtzDevice.actions
          │                                      │
          └────────► RecallPresetCommand ◄───────┘
                             │
                             ▼
              CanonPtzClient.executeCommand
                             │
                             ▼
                   XcHttpTransport.send
                             │
                             ▼
     GET /-wvhttp-01-/control.cgi?p=<preset>  →  Camera
```

## Implementation

| File               | Purpose                                                               |
| ------------------ | --------------------------------------------------------------------- |
| `index.ts`         | `CanonPtzDevice`: the TSR device (commands, actions, status)          |
| `state.ts`         | `convertStateToPtz`: timeline → `CanonPtzState`                       |
| `diff.ts`          | `diffStates`: state change → commands                                 |
| `camera/client.ts` | `CanonPtzClient`: probes the connection, validates and sends commands |
| `camera/commands/` | One class per XC command, such as `RecallPresetCommand`               |
| `camera/protocol/` | XC requests, responses, errors and `XcHttpTransport`                  |
| `$schemas/`        | Options, mappings and actions                                         |

The device is registered in `src/service/devices.ts` and `src/manifest.ts`.

**Options:** `host` and `port` are required. `https`, `username` and `password` are optional. Sending credentials without `https` also requires `allowInsecureAuth: true`.

**Timeline preset recall:**

```ts
// Mapping
options: { mappingType: MappingCanonPTZType.PresetMem }

// Timeline object content
content: { deviceType: DeviceType.CANON_PTZ, type: TimelineContentTypeCanonPtz.PRESET, preset: 3 }
```

- A preset is recalled when its value changes.
- If several preset objects are active, the last one in the resolved state wins.
- The preset must be an integer from 1 to the camera's preset count (100 if the camera doesn't report one). Otherwise nothing is sent and the error goes to `commandError`.

**Action preset recall:** `recallPreset` with `{ presetNumber }` sends the same command directly and returns `Ok` or `Error`.

**Connection and errors:**

- The camera is probed every 10s. It is connected when it is reachable and not in standby. Otherwise the status is `BAD`.
- Requests are sent one at a time and time out after 5s.
- A request succeeds only with an HTTP success status and a `Livescope-Status: 0` header. Anything else rejects with an `XcError`.

## Extension guide

1. Check the XC parameter in BPE-7216-011 (XC Control Specifications Document) and on the target camera model.
2. Add a command class implementing `Command<TRes>` in `camera/commands/`.
3. **For timeline control:** add the content type in `timeline-state-resolver-types` and the mapping in `$schemas/mappings.json`. Then extend `CanonPtzState`, `STATE_COMMANDS` in `diff.ts`, and `sendCommand`.
4. **For an action:** add it to `$schemas/actions.json` and to `CanonPtzDevice.actions`. Reuse the `id` and payload from `src/$schemas/generic-ptz-actions.json` if the action exists there.
5. Run `yarn generate-schema-types` after changing a schema.
6. Add tests and run them:

```sh
cd packages/timeline-state-resolver
npx jest src/integrations/canonPTZ
npx eslint src/integrations/canonPTZ
```

The tests are mocked, so verify new features on a real camera as well.

### Testing with a real camera

`packages/quick-tsr` plays a timeline against real devices. Its `input/` folder already contains Canon devices, mappings and preset timeline objects.

1. Set the camera's `host` and `port` in `packages/quick-tsr/input/devices.ts`.
2. Run `yarn build` in the repository root, because quick-tsr uses the built packages.
3. Run `yarn start` in `packages/quick-tsr`.
4. Change the `preset` values in `input/timeline.ts`. quick-tsr reloads the files when they are saved.

quick-tsr only plays the timeline. It can't trigger the `recallPreset` action.
