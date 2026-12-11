# PHP 扩展在 Docker 中的安装方法

## 决策表

| 方法 | 机制 | 可移植性 | 构建时间 | 控制力 | 推荐场景 |
|---|---|---|---|---|---|
| `docker-php-ext-install` | 从镜像自带的 PHP 源码编译 | 高（适用于任意 PHP 版本标签） | 较长（编译） | 完全（可用 configure 标志） | **多阶段构建（推荐）** |
| `apt-get install php8.2-*` | 安装 Debian 预构建包 | 低（绑定到 Debian PHP 版本） | 快（二进制安装） | 有限（Debian 的构建标志） | 仅快速原型开发 |

**建议：** 在多阶段构建中使用 `docker-php-ext-install`。它对扩展编译拥有完全控制权，能够在 PHP 版本升级时保持一致的工作方式，且构建时间成本被吸收在 builder 阶段中（不会进入最终镜像）。

## 重要提示：不存在 `php:8.2-fpm-slim` 镜像

Docker Hub 上**没有官方的 `php:X.Y-fpm-slim` 镜像**。PHP 镜像标签如下：

| 标签 | 基础操作系统 | 使用场景 |
|---|---|---|
| `php:8.2-fpm` | Debian Bookworm | **使用这个**（builder 和最终阶段均使用） |
| `php:8.2-fpm-alpine` | Alpine Linux | **不要使用**（本技能仅要求 Debian） |
| `php:8.2-fpm-bookworm` | Debian Bookworm（显式） | 与 `php:8.2-fpm` 相同 |
| `php:8.2-fpm-bullseye` | Debian Bullseye | 较旧的 Debian，除非有特殊需要请避免 |

多阶段构建通过从最终镜像中排除构建工具来减小镜像体积，而不是通过使用不同的基础标签。

## 统一核心扩展策略

每个 LNMP 项目**必须**安装以下核心 PHP 扩展。这个集合不可妥协，且在所有项目间必须保持相同：

| 扩展 | 安装方式 | 开发包（Debian） | 运行时包（Debian） | 用途 |
|---|---|---|---|---|
| `pdo` | `docker-php-ext-install` | （无，内置） | （无） | 数据库抽象层 |
| `pdo_mysql` | `docker-php-ext-install` | （无，内置） | （无） | MySQL PDO 驱动 |
| `zip` | `docker-php-ext-install` | `libzip-dev` | `libzip4` | ZIP 归档处理 |
| `intl` | `docker-php-ext-install` | `libicu-dev` | `libicu72`（版本可能不同） | 国际化 |
| `mbstring` | `docker-php-ext-install` | `libonig-dev` | `libonig5`（版本可能不同） | 多字节字符串处理 |
| `opcache` | `docker-php-ext-install` | （无，内置） | （无） | 字节码缓存（性能优化） |
| `bcmath` | `docker-php-ext-install` | （无，内置） | （无） | 任意精度数学运算 |

### 项目特定扩展

如果项目需要额外的扩展（例如 `gd`、`redis`、`imagick`），它们必须在核心扩展集**之后**在项目自己的 Dockerfile 中追加。核心扩展集不可移除或修改。

| 扩展 | 安装方式 | 开发包 | 运行时包 | 备注 |
|---|---|---|---|---|
| `redis` | `pecl install redis` + `docker-php-ext-enable redis` | （无） | （无） | PECL 扩展 |
| `gd` | `docker-php-ext-configure gd` + `docker-php-ext-install gd` | `libpng-dev libjpeg62-turbo-dev libfreetype6-dev` | `libpng16-16 libjpeg62-turbo libfreetype6` | 需要 configure 步骤 |
| `imagick` | `pecl install imagick` + `docker-php-ext-enable imagick` | `libmagickwand-dev` | `libmagickwand-6.q16-*` | PECL 扩展，较重 |

## 开发包到运行时包的映射

builder 阶段安装 `-dev` 包用于编译。最终阶段仅需要运行时库：

```
Builder（dev）            ->  Final（runtime）
---------------------------------------------
libzip-dev             ->  libzip4（或 libzip5）
libicu-dev             ->  libicu72（或 libicu71）
libonig-dev            ->  libonig5
libpng-dev             ->  libpng16-16
libjpeg62-turbo-dev    ->  libjpeg62-turbo
libfreetype6-dev       ->  libfreetype6
```

**版本特定的包名会随 Debian 发行版变化。** 在最终阶段使用动态检测模式以避免硬编码：

```dockerfile
RUN for lib in libzip libicu libonig; do \
        pkg=$(apt-cache search "^${lib}[0-9]+[a-z0-9]*$" 2>/dev/null \
            | grep -v -- "-dev\|-dbgsym\|-doc" \
            | awk '{print $1}' | sort -V | tail -1); \
        if [ -n "$pkg" ]; then apt-get install -y --no-install-recommends "$pkg"; fi; \
    done
```

这会自动检测正确的运行时包名，无论 Debian 版本如何。

## 多阶段构建模式

```
Builder 阶段（php:X.Y-fpm）
  |-- apt-get install 开发包
  |-- docker-php-ext-install 核心扩展
  |-- pecl install 项目特定扩展
  |-- composer install
  |-- （较大的镜像，包含编译器、头文件、开发库）
  v
Final 阶段（php:X.Y-fpm）
  |-- COPY --from=builder 扩展 + 配置
  |-- apt-get install 仅运行时库
  |-- COPY 应用源码
  |-- （较小的镜像，不包含构建工具）
```

将扩展安装放在 Dockerfile 靠前的位置，以最大化利用 Docker 层缓存。应用源码（频繁变更）应最后 COPY。
