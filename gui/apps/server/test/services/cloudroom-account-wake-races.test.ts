import { afterEach, expect, it, vi } from "vitest";
import { SandboxDirectory } from "../../src/services/cloudroom/sandboxes.js";

const versions = vi.hoisted(() => ({ run: async (): Promise<Record<string, string>> => ({}) }));
vi.mock("../../src/services/cloudroom/harness-versions.js", async original => ({ ...await original<object>(), macHarnessVersions: () => versions.run() }));
const account = { website: "https://fixture.invalid", userId: "11111111-1111-4111-8111-111111111111", token: "a".repeat(64) };
const project = { id: "project", repository: null, folder: "." };
const reply = () => Response.json({ thread: "thread", state: "awake", generation: 1, issue: null, origin: "https://core.fixture.invalid", token: "t".repeat(64) });
const deferred = <T>() => {
  let resolve!: (value: T) => void, reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
afterEach(() => { vi.unstubAllGlobals(); versions.run = async () => ({}); });

it("does not send a held wake under the account selected after it began", async () => {
  const held = deferred<Record<string, string>>();
  versions.run = () => held.promise;
  const fetch = vi.fn(async () => reply()); vi.stubGlobal("fetch", fetch);
  let current = account;
  const directory = new SandboxDirectory(async () => current);
  const old = directory.connection("thread", project, true).catch(error => error);
  current = { ...account, userId: "22222222-2222-4222-8222-222222222222" }; directory.reset();
  held.resolve({});
  expect(await old).toMatchObject({ message: expect.stringContaining("changed") });
  expect(fetch).not.toHaveBeenCalled();
  versions.run = async () => ({});
  expect(await directory.connection("thread", project, true)).toMatchObject({ url: "https://core.fixture.invalid" });
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("does not let an obsolete wake erase or back off the next account's pending wake", async () => {
  const first = deferred<Response>(), second = deferred<Response>();
  const fetch = vi.fn().mockImplementationOnce(() => first.promise).mockImplementationOnce(() => second.promise);
  vi.stubGlobal("fetch", fetch);
  const directory = new SandboxDirectory(async () => account);
  const old = directory.connection("thread", project, true).catch(error => error);
  await expect.poll(() => fetch.mock.calls.length).toBe(1);
  directory.reset();
  const next = directory.connection("thread", project, true);
  await expect.poll(() => fetch.mock.calls.length).toBe(2);
  first.reject(new Error("old transport disconnected"));
  expect(await old).toBeInstanceOf(Error);
  const shared = directory.connection("thread", project, true);
  second.resolve(reply());
  expect(await next).toEqual(await shared);
  expect(fetch).toHaveBeenCalledTimes(2);
});
