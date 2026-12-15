# Canon PTZ integration

Controls Canon PTZ cameras through the sessionless HTTP API of the **XC protocol**. The protocol is described in Canon's _XC Protocol Specifications_ (BPE-7216-011).

## Overview

| Functionality         | Status          |
| --------------------- | --------------- |
| Preset recall         | Implemented     |
| Pan control           | Not implemented |
| Tilt control          | Not implemented |
| Zoom control          | Not implemented |
| Preset movement speed | Not implemented |

Known limitations:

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

### Example: preset recall

**From the timeline**

This example follows a timeline object `cam1` that recalls preset 3, and shows what each step in the diagram produces:

```
1. Input: a mapping, and a timeline object on that layer
   options: { mappingType: MappingCanonPTZType.PresetMem }
   content: { deviceType: DeviceType.CANON_PTZ, type: TimelineContentTypeCanonPtz.PRESET, preset: 3 }

2. state.ts, convertStateToPtz: timeline state → device state
   { preset: { value: 3, timelineObjId: 'cam1' } }

3. diff.ts, diffStates: the preset value changed → one command
   { command: { type: 'presetMem', preset: 3 }, context: 'preset differ (3, undefined)', timelineObjId: 'cam1' }

4. index.ts, sendCommand: command → XC command
   new RecallPresetCommand(3)

5. camera/client.ts, executeCommand: validate, then serialize
   { endpoint: 'control.cgi', params: { p: 3 } }

6. camera/protocol/httpTransport.ts, send: one HTTP request
   GET http://<host>:<port>/-wvhttp-01-/control.cgi?p=3
```

**From an action**

The `recallPreset` action with `{ presetNumber: 3 }` skips timeline steps 1 to 3. It creates the same `RecallPresetCommand(3)` and continues from step 5.

## Implementation

### Files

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

### Configuration

`host` and `port` are required. `https`, `username` and `password` are optional. Sending credentials without `https` also requires `allowInsecureAuth: true`.

### Supported commands

| Command       | Timeline                                            | Action                              |
| ------------- | --------------------------------------------------- | ----------------------------------- |
| Recall preset | `TimelineContentTypeCanonPtz.PRESET` (`{ preset }`) | `recallPreset` (`{ presetNumber }`) |

### Connection and errors

- The camera is probed every 10s. It is connected when it is reachable and not in standby. Otherwise the status is `BAD`.
- Requests are sent one at a time and time out after 5s.
- A request succeeds only with an HTTP success status and a `Livescope-Status: 0` header. Anything else rejects with an `XcError`.

## Looking to support more commands?

1. Look up the command in Canon's _XC Protocol Specifications_ and confirm that the target camera model supports it.
2. Add a command class implementing `Command<TRes>` in `camera/commands/`.
3. **For timeline control:** add the content type in `timeline-state-resolver-types` and the mapping in `$schemas/mappings.json`. Then extend `CanonPtzState` and `convertStateToPtz` in `state.ts`, `CanonPtzCommand` and `STATE_COMMANDS` in `diff.ts`, and `sendCommand` in `index.ts`.
4. **For an action:** add it to `$schemas/actions.json` and to `CanonPtzDevice.actions`. Reuse the `id` and payload from `src/$schemas/generic-ptz-actions.json` if the action exists there.
5. Run `yarn build` in the repository root after changing a schema or the types package. It regenerates the schema types and rebuilds the packages that the tests import.
6. Add the command to the **Supported commands** table above.
7. Add tests and run them:

```sh
cd packages/timeline-state-resolver
npx jest src/integrations/canonPTZ
npx eslint src/integrations/canonPTZ
```

The tests are mocked, so verify new features on a real camera as well.

### Testing with a real camera

`packages/quick-tsr` plays a timeline against real devices. It reads the devices, mappings and timeline from its `input/` folder.

1. In `packages/quick-tsr/input/`, make sure that `devices.ts` has a Canon device with the camera's `host` and `port`, `mappings.ts` has a `PresetMem` mapping for it, and `timeline.ts` has a preset object on that layer.
2. Run `yarn build` in the repository root, because quick-tsr uses the built packages.
3. Run `yarn start` in `packages/quick-tsr`.
4. Change the `preset` values in `input/timeline.ts`. quick-tsr reloads the files when they are saved.
