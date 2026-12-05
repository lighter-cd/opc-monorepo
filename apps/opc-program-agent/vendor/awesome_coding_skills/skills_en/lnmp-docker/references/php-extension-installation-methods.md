# PHP Extension Installation Methods in Docker

## Decision Table

| Method | Mechanism | Portability | Build Time | Control | Recommended For |
|---|---|---|---|---|---|
| `docker-php-ext-install` | Compiles from PHP source bundled with the image | High (works with any PHP version tag) | Longer (compilation) | Full (configure flags available) | **Multi-stage builds (recommended)** |
| `apt-get install php8.2-*` | Installs Debian pre-built packages | Low (bound to Debian PHP version) | Fast (binary install) | Limited (Debian's build flags) | Quick prototyping only |

**Recommendation:** Use `docker-php-ext-install` in multi-stage builds. It has full control over extension compilation, works consistently across PHP version upgrades, and the build time cost is absorbed in the builder stage (never reaches the final image).

## Important: There Is No `php:8.2-fpm-slim` Image

There is **no official `php:X.Y-fpm-slim` image** on Docker Hub. The PHP image tags are:

| Tag | Base OS | Use Case |
|---|---|---|
| `php:8.2-fpm` | Debian Bookworm | **Use this** (both builder and final stages) |
| `php:8.2-fpm-alpine` | Alpine Linux | **Do not use** (this skill requires Debian) |
| `php:8.2-fpm-bookworm` | Debian Bookworm (explicit) | Same as `php:8.2-fpm` |
| `php:8.2-fpm-bullseye` | Debian Bullseye | Older Debian, avoid unless needed |

Multi-stage builds reduce image size by excluding build tools from the final image, not by using a different base tag.

## Unified Core Extension Strategy

Every LNMP project **must** install the following core PHP extensions. This set is non-negotiable and must be identical across all projects:

| Extension | Installation | Dev Package (Debian) | Runtime Package (Debian) | Purpose |
|---|---|---|---|---|
| `pdo` | `docker-php-ext-install` | (none, built-in) | (none) | Database abstraction layer |
| `pdo_mysql` | `docker-php-ext-install` | (none, built-in) | (none) | MySQL PDO driver |
| `zip` | `docker-php-ext-install` | `libzip-dev` | `libzip4` | ZIP archive handling |
| `intl` | `docker-php-ext-install` | `libicu-dev` | `libicu72` (version varies) | Internationalization |
| `mbstring` | `docker-php-ext-install` | `libonig-dev` | `libonig5` (version varies) | Multi-byte string processing |
| `opcache` | `docker-php-ext-install` | (none, built-in) | (none) | Bytecode cache (performance) |
| `bcmath` | `docker-php-ext-install` | (none, built-in) | (none) | Arbitrary precision math |

### Project-Specific Extensions

If a project needs additional extensions (e.g., `gd`, `redis`, `imagick`), they must be appended **after** the core set in the project's own Dockerfile. The core set must not be removed or modified.

| Extension | Installation | Dev Package | Runtime Package | Notes |
|---|---|---|---|---|
| `redis` | `pecl install redis` + `docker-php-ext-enable redis` | (none) | (none) | PECL extension |
| `gd` | `docker-php-ext-configure gd` + `docker-php-ext-install gd` | `libpng-dev libjpeg62-turbo-dev libfreetype6-dev` | `libpng16-16 libjpeg62-turbo libfreetype6` | Requires configure step |
| `imagick` | `pecl install imagick` + `docker-php-ext-enable imagick` | `libmagickwand-dev` | `libmagickwand-6.q16-*` | PECL extension, heavy |

## Dev Package to Runtime Package Mapping

The builder stage installs `-dev` packages for compilation. The final stage only needs the runtime libraries:

```
Builder (dev)            ->  Final (runtime)
---------------------------------------------
libzip-dev             ->  libzip4 (or libzip5)
libicu-dev             ->  libicu72 (or libicu71)
libonig-dev            ->  libonig5
libpng-dev             ->  libpng16-16
libjpeg62-turbo-dev    ->  libjpeg62-turbo
libfreetype6-dev       ->  libfreetype6
```

**Version-specific package names change with Debian releases.** Use dynamic detection in the final stage to avoid hardcoding:

```dockerfile
RUN for lib in libzip libicu libonig; do \
        pkg=$(apt-cache search "^${lib}[0-9]+[a-z0-9]*$" 2>/dev/null \
            | grep -v -- "-dev\|-dbgsym\|-doc" \
            | awk '{print $1}' | sort -V | tail -1); \
        if [ -n "$pkg" ]; then apt-get install -y --no-install-recommends "$pkg"; fi; \
    done
```

This auto-detects the correct runtime package names regardless of Debian version.

## Multi-Stage Build Pattern

```
Builder stage (php:X.Y-fpm)
  |-- apt-get install dev packages
  |-- docker-php-ext-install core extensions
  |-- pecl install project-specific extensions
  |-- composer install
  |-- (larger image with compilers, headers, dev libraries)
  v
Final stage (php:X.Y-fpm)
  |-- COPY --from=builder extensions + config
  |-- apt-get install runtime-only libraries
  |-- COPY application source
  |-- (smaller image without build tools)
```

Place extension installation early in the Dockerfile to maximize Docker layer caching. Application source (frequently changed) should be COPYed last.
