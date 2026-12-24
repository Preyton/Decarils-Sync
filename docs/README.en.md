# Decarils Sync

[Русский README](../README.md) · [Install ZIP](https://github.com/Preyton/Decarils-Sync/releases/download/v0.4.1/Decarils-Sync-0.4.1.zip) · [Security](../SECURITY.md) · [Apache 2.0](../LICENSE)

An independent YouTrack app that sends changes to **existing, imported GitHub Issues**. YouTrack's continuous GitHub import provides the opposite direction.

I use synchronization in my own work with GitHub and YouTrack and have tested changes both ways. Version 0.4.1 passes 39 local tests. New issue linking was tested with [the otters](https://github.com/Preyton/Decarils-Sync/issues/2). For new projects, follow the [setup guide](SETUP.md) and [test checklist](TESTING.md).

## Setup

1. Use a disposable GitHub repository and create an empty YouTrack project first (for example, Kanban with a short ID). Enable the built-in continuous import from GitHub and explicitly map the repository to this existing project. Check that the imported issue shows a **Source → GitHub** link.
2. Upload the ZIP under **Administration → Apps**, attach it to the project.
3. Configure the repository as `owner/repository`, a [fine-grained GitHub token](https://github.com/settings/personal-access-tokens) (Issues: Read and write), either per project or shared with an explicit project/repository allowlist, and an exclusive YouTrack group of trusted writers. Writers must also have Update Issue permission.
4. For automatic linking, set a [YouTrack token](https://www.jetbrains.com/help/youtrack/cloud/manage-permanent-token.html) in global app settings and enable automatic linking. Use only the YouTrack service; a personal token inherits your account permissions, so prefer a dedicated reader account when feasible. Manual mapping is available for diagnostics and recovery.
5. Enable writing on the test project and check a newly imported issue. The first changed checkbox should link the issue automatically. Read-only diagnostics and a project error journal are available.

**Troubleshooting:** On my YouTrack Cloud instance, automatically creating a project during import did not set the issue source link. Importing the same repository into an existing project worked. If the link is missing, keep write disabled; do not delete a working import just to troubleshoot. See [setup](SETUP.md).

Checkboxes in one clearly named section are eligible:

```markdown
## Acceptance criteria
- [ ] Save settings
- [x] Add documentation
```

The app can also sync title/body and explicit close/reopen transitions if individually enabled. It never creates or deletes issues on GitHub, does not sync PRs or comments, and will not write during known conflicts. It cannot provide an atomic compare-and-swap against GitHub's API. Review matching data access and keep the built-in import healthy. Closing/reopening uses the selected State field, not the Kanban Stage. Writing uses the configured token owner’s GitHub identity, not individual YouTrack users.

Test and package locally: `npm test`, then `python3 tools/build_zip.py`. No dependencies and no real credentials are required.

The project is not affiliated with GitHub or JetBrains.
