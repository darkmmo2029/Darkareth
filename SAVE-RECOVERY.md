# Save recovery

Drakareth runs one game server process per save file. The existing save format and browser roster key are unchanged.

## Before a production rollout

1. Preserve a private copy of the current server store before any restart or deployment. An ephemeral service can lose its filesystem on either event. A player's hero export cannot reconstruct the global store.
2. Place a verified copy of the existing JSON documents on storage that survives service replacement. Keep the mount outside the source directory. Point `DATA_FILE` at the file, for example `/var/data/drakareth/data.json`. The server needs write access to that directory.
3. For an existing world, set `REQUIRE_EXISTING_SAVE=1` so a missing mount or a mistyped path stops startup. Leave it unset only for an intentionally new world or disposable tests.
4. Test on a private copy first. Check the loaded document count, a known hero, inventory and guild, then restart and check again. Keep dated backups outside the service and test that they restore. A second file on the same volume cannot protect against losing the volume.

## What gets saved

The server checkpoints changes every five seconds and drains pending writes on SIGTERM or SIGINT. A WebSocket acknowledgement means the change entered memory. A sudden machine failure can lose changes since the last checkpoint. Each checkpoint syncs and renames temporary files, keeping the last verified generation in `DATA_FILE.bak`. An invalid primary falls back to that backup. Invalid files with no usable backup stop startup.

If startup fails, stop writers and preserve all generations, including temporary files. Restore a verified backup privately, then restart with the existing-world guard enabled. Do not commit save files, put them in the public asset directory or send them in chat.

The browser also keeps a local recovery copy of the hero roster. It can recover a damaged or missing roster in the same browser profile. Clearing site data removes both copies. The existing hero export contains a login key and belongs in private storage.

## Checks

Run `node tests/save-recovery.mjs` from the repository after installing dependencies. This uses temporary storage and a local WebSocket client. Run `node tests/accessories.mjs` with Chromium available to test browser recovery, intentional deletion and equipment persistence.
