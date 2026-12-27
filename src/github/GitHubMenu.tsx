import { useContext, useEffect, useState } from "react";
import {
  Button,
  Menu,
  MenuItem,
  MenuTrigger,
  Popover,
} from "react-aria-components";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faGithub } from "@fortawesome/free-brands-svg-icons";
import { LockState } from "@zmkfirmware/zmk-studio-ts-client/core";

import { Tooltip } from "../misc/Tooltip";
import { ConnectionContext } from "../rpc/ConnectionContext";
import { LockStateContext } from "../rpc/LockStateContext";
import { useConnectedDeviceData } from "../rpc/useConnectedDeviceData";
import { useSub } from "../usePubSub";
import { useSession } from "./auth";
import { actionsUrl, configProblem } from "./client";
import { GitHubSettingsModal } from "./GitHubSettingsModal";
import { enable, useGitHubConfig } from "./settings";

export interface GitHubMenuProps {
  onBuildFirmware: () => void;
  onSyncNow: () => void;
}

const item =
  "px-2 py-1 hover:bg-base-200 rac-focus:bg-base-200 rac-disabled:opacity-50";

/** The header button for GitHub sync. */
export const GitHubMenu = ({ onBuildFirmware, onSyncNow }: GitHubMenuProps) => {
  const [showSettings, setShowSettings] = useState(false);
  const config = useGitHubConfig();
  const signedIn = useSession().status === "signed-in";
  const connected = signedIn && !configProblem(config);
  useEffect(() => {
    if (signedIn) enable();
  }, [signedIn]);

  const { conn } = useContext(ConnectionContext);
  const unlocked =
    useContext(LockStateContext) ===
    LockState.ZMK_STUDIO_CORE_LOCK_STATE_UNLOCKED;
  const [unsaved, setUnsaved] = useConnectedDeviceData<boolean>(
    { keymap: { checkUnsavedChanges: true } },
    (r) => r.keymap?.checkUnsavedChanges,
    true,
  );
  useSub("rpc_notification.keymap.unsavedChangesStatusChanged", setUnsaved);

  const disabled = connected ? [] : ["sync", "build", "actions"];
  // Only what is saved on the keyboard is committed.
  if (!conn || !unlocked || unsaved !== false) disabled.push("sync");

  return (
    <>
      <GitHubSettingsModal
        open={showSettings}
        onClose={() => setShowSettings(false)}
        unsavedChanges={!!conn && unsaved !== false}
      />
      <MenuTrigger>
        <Tooltip label="GitHub">
          <Button className="relative flex items-center justify-center p-1.5 rounded hover:bg-base-300">
            <FontAwesomeIcon
              icon={faGithub}
              className="w-4 mx-1"
              aria-label="GitHub"
            />
            {connected && (
              <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-green-500" />
            )}
          </Button>
        </Tooltip>
        <Popover>
          <Menu
            className="shadow-md rounded bg-base-100 text-base-content cursor-pointer overflow-hidden"
            disabledKeys={disabled}
          >
            <MenuItem
              id="settings"
              className={item}
              onAction={() => setShowSettings(true)}
            >
              GitHub settings
            </MenuItem>
            <MenuItem id="sync" className={item} onAction={onSyncNow}>
              Sync now
            </MenuItem>
            <MenuItem id="build" className={item} onAction={onBuildFirmware}>
              Build firmware
            </MenuItem>
            <MenuItem
              id="actions"
              className={item}
              href={connected ? actionsUrl(config.repo) : undefined}
              target="_blank"
            >
              Open Actions page
            </MenuItem>
          </Menu>
        </Popover>
      </MenuTrigger>
    </>
  );
};
