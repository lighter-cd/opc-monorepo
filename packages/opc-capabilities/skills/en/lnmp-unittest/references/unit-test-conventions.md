# Unit Test Conventions Reference

## Class and File Naming

### One-to-One Mapping

Each test class corresponds to exactly one source class:

| Source Class | Test Class |
|--------------|------------|
| `src/service/AuthService.php` | `unit_tests/AuthServiceTest.php` |
| `src/model/Employee.php` | `unit_tests/EmployeeTest.php` |
| `src/utils/Validator.php` | `unit_tests/ValidatorTest.php` |

- File name format: `{SourceClass}Test.php`
- Namespace matches the source class (following PSR-4), e.g., `namespace Tests\Service;`

### Method Naming

Method names should describe **behavior** not implementation details:

```php
// Good: describes behavior
public function testLoginWithValidCredentialsReturnsToken(): void
public function testLoginWithLockedAccountThrowsException(): void

// Bad: describes internal method name
public function testLoginFunction(): void
public function testCheckCredentialsAndReturnToken(): void
```

## Mock Rules

### No Real External Services

All external dependencies must be replaced by mocks:

| External Service | Mock Approach |
|-----------------|---------------|
| Database queries | `$repo = $this->createMock(UserRepositoryInterface::class)` |
| HTTP API calls | `$httpClient = $this->createMock(HttpClientInterface::class)` |
| Cache/Redis | `$cache = $this->createMock(CacheInterface::class)` |
| Filesystem | `$filesystem = $this->createMock(FilesystemInterface::class)` |

### Common Mock Patterns

```php
// 1. Basic mock: return value
$mock = $this->createMock(SomeInterface::class);
$mock->method('find')->willReturn($result);

// 2. Mock exception
$mock->method('save')->willThrowException(new DatabaseException());

// 3. Mock with argument matching
$mock->method('send')
    ->with($this->equalTo('expected_arg'))
    ->willReturn(true);

// 4. Mock invocation count verification
$mock->expects($this->once())->method('execute');
$mock->expects($this->never())->method('rollback');
$mock->expects($this->exactly(3))->method('retry');

// 5. Fluent interface mock
$query = $this->createMock(QueryBuilder::class);
$query->method('where')->willReturnSelf();
$query->method('orderBy')->willReturnSelf();
$query->method('get')->willReturn($collection);
```

### getMockBuilder Usage

For advanced configuration like partial constructor disabling:

```php
$partial = $this->getMockBuilder(UserService::class)
    ->disableOriginalConstructor()
    ->onlyMethods(['sendEmail'])
    ->getMock();

$partial->expects($this->once())->method('sendEmail');
```

## Data Provider Convention

Use `@dataProvider` for multi-input/expected-output scenarios to reduce code duplication:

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

- Data providers must be `public static` methods.
- Use named keys (e.g., `'empty string'`) instead of numeric indices for readable failure reports.
- Providers should cover boundary conditions without over-parameterizing.

## Test Independence Guidelines

- **No `@depends`**: Tests should be runnable in any order. Dependencies cause cascading failures.
- **No shared static/instance properties**: Each test method should create independent dependencies via `setUp()` or factory methods.
- **`setUp()` / `tearDown()`**: Only override when truly needed.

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

## Assertion Best Practices

| Assertion Method | Purpose |
|-----------------|---------|
| `assertSame()` | Strict comparison (===), most common |
| `assertEquals()` | Loose comparison (==), good for object value equality |
| `assertEmpty()` / `assertNotEmpty()` | Check empty/non-empty |
| `assertNull()` / `assertNotNull()` | Check null |
| `assertInstanceOf()` | Check type |
| `assertCount()` | Check array/collection element count |
| `assertArrayHasKey()` | Check array key exists |
| `expectException()` | Assert expected exception |

See: `examples/AuthServiceTest.php.template`
