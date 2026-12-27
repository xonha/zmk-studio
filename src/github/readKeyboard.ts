// Takes a snapshot of the keymap, physical layouts and behavior names from the
// keyboard.

import type { RpcConnection } from "@zmkfirmware/zmk-studio-ts-client";

import { call_rpc } from "../rpc/logging";
import type { KeyboardState } from "./keymapSync";

export async function readKeyboard(
  conn: RpcConnection,
): Promise<KeyboardState> {
  const fail = () =>
    new Error("Could not read the keymap back from the keyboard.");

  const keymap = (await call_rpc(conn, { keymap: { getKeymap: true } }))?.keymap
    ?.getKeymap;
  const physicalLayouts = (
    await call_rpc(conn, { keymap: { getPhysicalLayouts: true } })
  )?.keymap?.getPhysicalLayouts;
  const ids = (await call_rpc(conn, { behaviors: { listAllBehaviors: true } }))
    ?.behaviors?.listAllBehaviors?.behaviors;
  if (!keymap || !physicalLayouts || !ids) throw fail();

  const behaviors: KeyboardState["behaviors"] = {};
  for (const behaviorId of ids) {
    const details = (
      await call_rpc(conn, {
        behaviors: { getBehaviorDetails: { behaviorId } },
      })
    )?.behaviors?.getBehaviorDetails;
    if (!details) throw fail();
    behaviors[details.id] = details.displayName;
  }

  return { layers: keymap.layers, behaviors, physicalLayouts };
}
