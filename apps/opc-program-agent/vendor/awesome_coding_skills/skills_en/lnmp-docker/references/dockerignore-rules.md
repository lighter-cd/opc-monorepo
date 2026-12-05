# `.dockerignore` Rules — Detailed Reference

The `.dockerignore` file at the project root prevents runtime data, development override files, and non-essential files from being included in the Docker build context. This is critical because the `COPY src/ .` instruction in the production stage could otherwise copy stale `runtime/` or `storage/` directories that exist on the host inside `src/`.

## Required Entries

Every LNMP project **must** include at least the following:

```dockerignore
# Runtime data — mounted as volumes, never packaged into the image
src/runtime/
src/storage/

# Environment files
.env
.env.local
.env.*.local

# Development and test compose override files
docker-compose.dev.yml
docker-compose.test.yml
docker-compose.override.yml

# Test suites — mounted read-only by the test service
unit_tests/
API_tests/
run_tests.sh

# Version control and documentation
.git/
.gitignore
*.md

# IDE and OS artifacts
.idea/
.vscode/
.DS_Store
Thumbs.db
```

Project-specific entries can be appended (e.g., `node_modules/`, `*.log`), but the entries above must not be removed.

## Why This Matters

- Without `.dockerignore`, `docker build` from the project root sends **all** files — including `runtime/`, `storage/`, `.git/`, and test suites — to the Docker daemon as the build context, increasing build time and image size.
- If `runtime/` or `storage/` directories exist on the host (from a previous `docker compose up`), their contents would be copied into the image and override named volume mounts at runtime, causing stale data or permission errors.

See: `examples/.dockerignore.template`
