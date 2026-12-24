# Decarils Sync

[Русский README](../README.md) · [Install ZIP](https://github.com/Preyton/Decarils-Sync/releases/download/v0.4.0-preview/Decarils-Sync-0.4.0.zip) · [Security](../SECURITY.md) · [Apache 2.0](../LICENSE)

An independent YouTrack app that sends changes to **existing, imported GitHub Issues**. YouTrack's continuous GitHub import provides the opposite direction.

I use synchronization in my own work with GitHub and YouTrack and have tested changes both ways. Version 0.4.0 passes all 31 local tests. For new projects, follow the [setup guide](SETUP.md) and [test checklist](TESTING.md).

## Setup

1. Use a disposable GitHub repository and create an empty YouTrack project first (for example, Kanban with a short ID). Enable the built-in continuous import from GitHub and explicitly map the repository to this existing project. Check that the imported issue shows a **Source → GitHub** link.
2. Upload the ZIP under **Administration → Apps**, attach it to the project.
3. Configure the repository as `owner/repository`, a fine-grained GitHub token restricted to that repository (Issues: Read and write), and an exclusive YouTrack group of trusted writers. Writers must also have Update Issue permission.
4. Keep writing disabled. Open **Project settings → Decarils Sync → verify and save mappings**. The widget and configuration labels are currently in Russian; see the [detailed setup guide](SETUP.md).
5. Check an issue with the read-only `decarils-sync-check` action. Then enable writing and test with a single issue.

**Troubleshooting:** On my YouTrack Cloud instance, automatically creating a project during import did not set the issue source link. Importing the same repository into an existing project worked. If the link is missing, keep write disabled; do not delete a working import just to troubleshoot. See [setup](SETUP.md).

Checkboxes in one clearly named section are eligible:

```markdown
## Acceptance criteria
- [ ] Save settings
- [x] Add documentation
```

The app can also sync title/body and explicit close/reopen transitions if individually enabled. It never creates or deletes issues on GitHub, does not sync PRs or comments, and will not write during known conflicts. It cannot provide an atomic compare-and-swap against GitHub's API. Review matching data access and keep the built-in import healthy. Writing uses the project token owner’s GitHub identity, not individual YouTrack users.

Test and package locally: `npm test`, then `python3 tools/build_zip.py`. No dependencies and no real credentials are required.

The project is not affiliated with GitHub or JetBrains.
