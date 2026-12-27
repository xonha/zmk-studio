import { FormEvent, useCallback, useEffect, useState } from "react";
import { Button } from "react-aria-components";

import { GenericModal } from "../GenericModal";
import { ExternalLink } from "../misc/ExternalLink";
import { useModalRef } from "../misc/useModalRef";
import { createAccount, Repository } from "./account";
import { session, tokens, useSession } from "./auth";
import { configProblem, createGitHubClient, GitHubConfig } from "./client";
import { installUrl } from "./config";
import { disconnect, loadConfig, saveConfig } from "./settings";

export interface GitHubSettingsModalProps {
  open: boolean;
  onClose: () => void;
  /** Signing in leaves the page, which would lose these. */
  unsavedChanges: boolean;
}

const button =
  "rounded bg-base-200 hover:bg-base-300 px-3 py-2 rac-disabled:opacity-50";
const field = "rounded border border-base-300 bg-base-100 px-2 py-1 min-w-0";
const row = "grid grid-cols-[8rem_1fr] items-center";

const messageOf = (e: unknown) =>
  e instanceof Error ? e.message : "Something went wrong.";

/** Loads a list whenever `load` changes; undefined while it is not there. */
function useList<T>(
  load: (() => Promise<T>) | undefined,
  onError: (message: string) => void,
) {
  const [result, setResult] = useState<{ load: unknown; value: T }>();

  useEffect(() => {
    let stale = false;
    load?.().then(
      (value) => !stale && setResult({ load, value }),
      (e) => !stale && onError(messageOf(e)),
    );
    return () => {
      stale = true;
    };
  }, [load, onError]);

  return result && result.load === load ? result.value : undefined;
}

interface ChoiceProps {
  label: string;
  value: string;
  options: string[] | undefined;
  onChange: (value: string) => void;
}

const Choice = ({ label, value, options, onChange }: ChoiceProps) => (
  <label className={row}>
    <span>{label}</span>
    <select
      className={field}
      value={options?.includes(value) ? value : ""}
      disabled={!options?.length}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="" disabled>
        {!options ? "..." : options.length ? "Choose" : "None found"}
      </option>
      {options?.map((option) => <option key={option}>{option}</option>)}
    </select>
  </label>
);

/** The only option is chosen for the user. */
const only = (value: string, options: string[] | undefined) =>
  options && !options.includes(value)
    ? options.length === 1
      ? options[0]
      : ""
    : value;

const account = createAccount(tokens);

interface FormProps {
  onClose: () => void;
  isOpen: () => boolean;
}

/** Mounted while the modal is open and there is a session. */
const SettingsForm = ({ onClose, isOpen }: FormProps) => {
  const [config, setConfig] = useState(loadConfig);
  const [branch, setBranch] = useState(config.branch);
  const [error, setError] = useState<string>();
  const [checking, setChecking] = useState(false);
  const [refresh, setRefresh] = useState(0);

  const update = (changes: Partial<GitHubConfig>) => {
    setError(undefined);
    setConfig((current) => ({ ...current, ...changes }));
  };

  const login = useList(
    useCallback(() => account.login(), []),
    setError,
  );
  const repositories = useList<Repository[]>(
    useCallback(() => {
      void refresh;
      return account.repositories();
    }, [refresh]),
    setError,
  );
  const repo = repositories?.find(
    (r) => r.fullName === only(config.repo, names(repositories)),
  );

  // The saved branch belongs to the saved repository.
  useEffect(() => {
    if (!repo) return;
    const saved = loadConfig();
    const next =
      repo.fullName === saved.repo && saved.branch
        ? saved.branch
        : repo.defaultBranch;
    setBranch(next);
    setConfig((current) => ({
      ...current,
      repo: repo.fullName,
      branch: next,
    }));
  }, [repo]);

  const ready = repo && config.repo === repo.fullName;
  const keymaps = useList(
    useCallback(
      () => account.keymaps(config.repo, config.branch),
      [config.repo, config.branch],
    ),
    setError,
  );
  const workflows = useList(
    useCallback(() => account.workflows(config.repo), [config.repo]),
    setError,
  );
  const path = only(config.path, ready ? keymaps : undefined);
  const workflow = only(config.workflow, ready ? workflows : undefined);

  /** Takes over what was typed in the branch field. */
  const commitBranch = () => {
    if (branch.trim() !== config.branch) update({ branch: branch.trim() });
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (branch.trim() !== config.branch) return commitBranch();
    const next = { ...config, path, workflow };
    const problem = configProblem(next);
    if (problem) {
      setError(problem);
      return;
    }
    setError(undefined);
    setChecking(true);
    try {
      await createGitHubClient(next, tokens).verify();
      // Closed while checking: the user cancelled.
      if (!isOpen()) return;
      saveConfig(next);
      onClose();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setChecking(false);
    }
  }

  async function signOut() {
    try {
      await session.signOut();
      disconnect();
      onClose();
    } catch (e) {
      setError(messageOf(e));
    }
  }

  return (
    <form onSubmit={submit} className="mt-3 flex flex-col gap-2">
      <p>
        Signed in{login && " as "}
        <strong>{login}</strong>
      </p>
      {repositories?.length === 0 ? (
        <>
          <p>
            No repository is available yet.{" "}
            <ExternalLink href={installUrl}>
              Choose repositories on GitHub
            </ExternalLink>
            , then refresh.
          </p>
          <Button
            className={`${button} self-start`}
            onPress={() => setRefresh((n) => n + 1)}
          >
            Refresh
          </Button>
        </>
      ) : (
        <>
          <Choice
            label="Repository"
            value={config.repo}
            options={repositories && names(repositories)}
            onChange={(repo) => update({ repo, path: "", workflow: "" })}
          />
          <label className={row}>
            <span>Branch</span>
            <input
              className={field}
              spellCheck={false}
              value={branch}
              disabled={!ready}
              onChange={(e) => setBranch(e.target.value)}
              onBlur={commitBranch}
            />
          </label>
          <Choice
            label="Keymap path"
            value={path}
            options={ready ? keymaps : undefined}
            onChange={(path) => update({ path })}
          />
          <Choice
            label="Workflow file"
            value={workflow}
            options={ready ? workflows : undefined}
            onChange={(workflow) => update({ workflow })}
          />
        </>
      )}
      {error && (
        <p role="alert" className="text-red-600">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-3 mt-2">
        <Button className={`${button} mr-auto`} onPress={signOut}>
          Sign out
        </Button>
        <Button className={button} onPress={onClose}>
          Cancel
        </Button>
        <Button
          type="submit"
          className={button}
          isDisabled={checking || !ready}
        >
          {checking ? "Checking..." : "Save"}
        </Button>
      </div>
    </form>
  );
};

const names = (repositories: Repository[]) =>
  repositories.map((r) => r.fullName);

export const GitHubSettingsModal = ({
  open,
  onClose,
  unsavedChanges,
}: GitHubSettingsModalProps) => {
  const ref = useModalRef(open);
  const state = useSession();

  return (
    <GenericModal
      ref={ref}
      onClose={onClose}
      className="w-[32rem] max-w-[90vw]"
    >
      <h2 className="mb-2 text-lg">GitHub sync</h2>
      <p>
        Saving to the keyboard also commits the changed keys and layer names to
        your ZMK config repository.
      </p>
      {open && state.status === "signed-in" ? (
        <SettingsForm onClose={onClose} isOpen={() => !!ref.current?.open} />
      ) : (
        <div className="mt-3 flex flex-col gap-2">
          {state.status === "unavailable" && (
            <p role="alert" className="text-red-600">
              {state.message}
            </p>
          )}
          {state.status === "signed-out" && (
            <p>
              {unsavedChanges
                ? "Save or discard your changes first: signing in leaves this page."
                : "Signing in leaves this page, so you will connect the keyboard again afterwards."}
            </p>
          )}
          <div className="flex justify-end gap-3 mt-2">
            <Button className={button} onPress={onClose}>
              Cancel
            </Button>
            {state.status === "unavailable" ? (
              <Button className={button} onPress={() => session.check()}>
                Try again
              </Button>
            ) : (
              <Button
                className={button}
                isDisabled={state.status !== "signed-out" || unsavedChanges}
                onPress={() => window.location.assign("/auth/login")}
              >
                Sign in with GitHub
              </Button>
            )}
          </div>
        </div>
      )}
    </GenericModal>
  );
};
