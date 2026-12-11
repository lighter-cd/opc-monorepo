# 单元测试约定详解

## 类与文件命名

### 一对一对应关系

每个测试类对应且仅对应一个源类：

| 源类 | 测试类 |
|------|--------|
| `src/service/AuthService.php` | `unit_tests/AuthServiceTest.php` |
| `src/model/Employee.php` | `unit_tests/EmployeeTest.php` |
| `src/utils/Validator.php` | `unit_tests/ValidatorTest.php` |

- 文件名格式：`{SourceClass}Test.php`
- 命名空间与源类一致（遵循 PSR-4），例如 `namespace Tests\Service;`

### 方法命名

方法名应描述**行为**而非实现细节：

```php
// 推荐：描述行为
public function testLoginWithValidCredentialsReturnsToken(): void
public function testLoginWithLockedAccountThrowsException(): void

// 不推荐：描述内部方法名
public function testLoginFunction(): void
public function testCheckCredentialsAndReturnToken(): void
```

## Mock 规则

### 禁止连接真实外部服务

所有外部依赖必须通过 mock 替代：

| 外部服务 | Mock 方式 |
|---------|-----------|
| 数据库查询 | `$repo = $this->createMock(UserRepositoryInterface::class)` |
| HTTP API 调用 | `$httpClient = $this->createMock(HttpClientInterface::class)` |
| 缓存/Redis | `$cache = $this->createMock(CacheInterface::class)` |
| 文件系统 | `$filesystem = $this->createMock(FilesystemInterface::class)` |

### 常用 Mock 模式

```php
// 1. 基础 Mock：返回值
$mock = $this->createMock(SomeInterface::class);
$mock->method('find')->willReturn($result);

// 2. Mock 异常
$mock->method('save')->willThrowException(new DatabaseException());

// 3. Mock 调用参数断言
$mock->method('send')
    ->with($this->equalTo('expected_arg'))
    ->willReturn(true);

// 4. Mock 调用次数验证
$mock->expects($this->once())->method('execute');
$mock->expects($this->never())->method('rollback');
$mock->expects($this->exactly(3))->method('retry');

// 5. 链式调用 Mock
$query = $this->createMock(QueryBuilder::class);
$query->method('where')->willReturnSelf();
$query->method('orderBy')->willReturnSelf();
$query->method('get')->willReturn($collection);
```

### getMockBuilder 用法

当需要部分禁用构造函数或其他高级配置时：

```php
$partial = $this->getMockBuilder(UserService::class)
    ->disableOriginalConstructor()
    ->onlyMethods(['sendEmail'])
    ->getMock();

// 真实 sendEmail 被 mock，其他方法保持真实逻辑
$partial->expects($this->once())->method('sendEmail');
```

## Data Provider 约定

对多组输入/预期输出的场景，使用 `@dataProvider` 减少代码重复：

```php
use PHPUnit\Framework\TestCase;

class ValidatorTest extends TestCase
{
    /** @dataProvider provideInvalidEmails */
    public function testValidateEmailReturnsFalseForInvalid(string $email): void
    {
        $validator = new Validator();
        $this->assertFalse($validator->validateEmail($email));
    }

    public static function provideInvalidEmails(): array
    {
        return [
            'empty string'    => [''],
            'no at sign'      => ['userexample.com'],
            'no domain'       => ['user@'],
            'double dots'     => ['user@example..com'],
            'spaces'          => ['user @example.com'],
        ];
    }
}
```

- Data Provider 必须是 `public static` 方法。
- 使用具名键（如 `'empty string'`）替代数字索引，使失败报告更可读。
- Provider 应提供足够覆盖边界条件的数据，但避免过度参数化。

## 测试独立性准则

- **禁止 `@depends`**：测试应能任意顺序运行。依赖关系意味着第一个失败会级联导致后续全挂。
- **禁止共享静态/实例属性**：每个测试方法应通过 `setUp()` 或工厂方法创建独立依赖。
- **`setUp()` 与 `tearDown()`**：仅在真正需要时才覆盖，避免无意义开销。

```php
class EmployeeServiceTest extends TestCase
{
    private EmployeeRepositoryInterface $repo;
    private EmployeeService $service;

    protected function setUp(): void
    {
        parent::setUp();
        $this->repo = $this->createMock(EmployeeRepositoryInterface::class);
        $this->service = new EmployeeService($this->repo);
    }

    public function testFindByIdReturnsEmployee(): void
    {
        $this->repo->method('find')->with(1)->willReturn(new Employee());
        $result = $this->service->findById(1);
        $this->assertInstanceOf(Employee::class, $result);
    }
}
```

## 断言最佳实践

| 断言方法 | 用途 |
|---------|------|
| `assertSame()` | 严格比较（===），最常用 |
| `assertEquals()` | 松散比较（==），适合对象值相等 |
| `assertEmpty()` / `assertNotEmpty()` | 检查空/非空 |
| `assertNull()` / `assertNotNull()` | 检查 null |
| `assertInstanceOf()` | 检查类型 |
| `assertCount()` | 检查数组/集合元素数量 |
| `assertArrayHasKey()` | 检查数组键是否存在 |
| `expectException()` | 断言预期异常 |

参见：`examples/AuthServiceTest.php.template`
