Please revise the plan according with the following requirements:

# Considerations

Mandatory Requirements:

## 1. Hard Gate (One-Vote Veto)

Core principle: The code must run, and it must run exactly what the prompt requires.

### 1.1 Absolute Executability

1. One-command startup: Deliverables for full-stack projects must strictly support startup with `docker compose up`. If any error occurs during startup (such as missing dependencies, port conflicts, or configuration errors), it is immediately disqualified.
2. Environment isolation: "Works on my machine" is strictly unacceptable. The code must not depend on local absolute paths, specific global environment variables, or system libraries not declared in the Dockerfile.
3. Documentation consistency: The startup steps in README must be real and valid. Reviewers should be able to run the project without guessing or modifying source code.

### 1.2 Strict Relevance to the Prompt

1. Alignment with core objective: Development must strictly target the business objective described in the prompt. For example, if the prompt requires "a customer service system supporting multi-turn conversation," implementing only "single-turn Q&A" is considered off-topic.
2. No unauthorized simplification: Do not reduce development difficulty by substantially cutting features or replacing core requirements (for example, simplifying "real-time WebSocket communication" into "HTTP polling").

## 2. Delivery Completeness

Core principle: Deliver a product prototype, not code fragments.

### 2.1 Engineering Structure in Place (0-1 Completeness)

1. Project form: The deliverable must be a complete engineering project with a clear directory structure (such as `src`, `docs`, `config`, `public`, `tests`, etc.) and code hierarchy.
2. No fragments: Submitting single-file code (such as a several-thousand-line `main.py` or `index.html`) or only core-function snippets is strictly prohibited. Complete configuration files (`package.json`, `pom.xml`, `requirements.txt`, etc.) are required.

### 2.2 Real Logic Implementation (No Mock Deception)

1. Real logic: Unless the prompt explicitly requires mock data (or involves inaccessible external APIs), core business logic must be genuinely implemented.
2. No hardcoding: For example, a login API cannot directly return `return "Login Success"`; it must include validation logic. A query API cannot directly return a hardcoded JSON list; it must include data query or processing logic.

## 3. Engineering and Architecture Quality

Core principle: Code must be maintainable, follow common industry standards, and align with best practices.

### 3.1 Reasonable Layered Architecture

1. Separation of responsibilities: The code structure should reflect "high cohesion, low coupling."
2. Backend: A standard layered architecture is recommended. Mixing database operations, business logic, and API definitions in one function is strictly prohibited.
3. Frontend: Components should be reasonably split to avoid thousand-line "god components."
4. File organization: Directory names should be semantic and self-explanatory (such as `/utils`, `/components`, `/api`).

### 3.2 Maintainability and Extensibility

1. No throwaway code: Logic design should consider extensibility, avoiding excessive magic numbers and deeply nested `if-else` structures.

## 4. Testing Standards

The project must provide a complete and executable testing and validation plan, along with related testing materials, as a required part of system acceptance. The goal is to verify the correctness, stability, and robustness of core functions, critical business logic, and exception handling.

Testing must include both unit tests and API functional tests. Both are mandatory for acceptance and cannot be omitted. Requirements and examples are as follows:

### 4.1 Unit Test Requirements and Examples

Unit tests should cover major functional modules, core logic flows, and key boundary scenarios, with emphasis on validating correctness of internal logic.

Examples:

- For core business calculation logic, provide corresponding unit test cases to verify whether processing results for normal input, boundary input, and invalid input meet expectations.
- For key state transition logic (such as task creation, execution, failure, and retry), provide separate unit tests to verify behavior correctness under each state.
- For exception handling logic, construct exception scenarios (such as null values and out-of-range parameters) to verify that the system correctly returns error messages while remaining stable.

### 4.2 API Functional Test Requirements and Examples

API functional tests should cover major externally exposed APIs to validate functional completeness and stability under different input conditions.

Examples:

- For core business APIs, provide API call tests to verify that correct responses are returned under normal request parameters.
- For abnormal scenarios such as missing parameters, invalid parameter formats, and insufficient permissions, provide corresponding API test cases to verify that error codes and error messages comply with API design specifications.
- For APIs involving data mutation, verify correctness of system state or data results before and after API calls.

### 4.3 Test Execution Method and Output Requirements

The project root directory must include the following test directory structure, as mandatory items during acceptance:

- `unit_tests/`: stores unit test scripts and related testing resources.
- `API_tests/`: stores API functional test scripts and related testing resources.

All tests must be organized and executed through shell scripts. The scripts must support one-click execution and be repeatable.

Examples:

- Provide a unified test execution script in the project root (such as `run_tests.sh`). After execution, the script should automatically run all test cases under `unit_tests/` and `API_tests/`.
- During test execution, clear and readable test result information should be output to terminal or log files, including execution status (pass/fail), failure reasons, and necessary error logs for each test case.
- After execution, a summary should be output (such as total cases, passed cases, failed cases) to help acceptance reviewers quickly assess coverage and execution status.

### 4.4 Acceptance Criteria

Test cases must cover the vast majority of function points and primary business logic paths. During acceptance, reviewers can run test scripts and inspect test outputs to confirm that tests execute completely and results meet expectations.

If unit tests or API tests are missing, coverage is clearly insufficient, test scripts cannot run, or test output is unclear, the deliverable is deemed to fail acceptance requirements.

## 5. Engineering Details and Professionalism

Core principle: Hold yourself to production-grade code standards.

### 5.1 Robust Error Handling

1. Graceful degradation: When an API fails, it should return standard HTTP status codes and clear JSON error messages (for example, `{"code": 400, "msg": "Invalid email format"}`). Directly exposing raw stack traces or causing the service to crash without response is strictly prohibited.
2. Frontend fault tolerance: If an API request fails, the UI should provide a corresponding toast message or fallback page. White screens or no response are unacceptable.

### 5.2 Standardized Logging

1. Effective logging: Key business flows (such as login, payment, and data changes) must have log output.
2. Log quality: Logs should include essential context for troubleshooting. Meaningless logs (such as `print("here")`, `console.log("111")`) are not acceptable.

### 5.3 Security and Parameter Validation

1. Input defense: Validate all incoming frontend parameters (Body, Query, Path) for legality (non-empty checks, format checks, length constraints).
2. Basic security: Avoid obvious vulnerabilities (such as directly concatenating SQL strings or storing passwords in plaintext on the frontend).

## 6. Depth of Requirement Understanding

Core principle: Finish it, do it right, and do it well.

### 6.1 Identify Implicit Constraints

1. Business closure: Beyond implementing literal functions, also consider business scenario rationality. For example:
   - E-commerce system: Inventory deduction must not go below zero.
   - Booking system: Duplicate bookings within the same time slot must not be allowed.
2. Logical consistency: Data flow must be logically coherent. Cases where the frontend shows success but backend data is not stored are unacceptable.

### 6.2 Reject Mechanical Translation

1. Scenario adaptation: Implementation should fit the user scale and usage scenarios defined by the prompt, rather than mechanically applying generic templates.

## 7. Aesthetics (Frontend / Full-stack / Mobile Topics Only)

Core principle: The interface should be clean and modern, with basic interactive usability.

### 7.1 Visual Standards

1. Neat layout: Elements should be aligned with consistent spacing (reasonable margin/padding), with no content overflow, misalignment, or garbled text.
2. Harmonious colors: Color combinations should align with the primary palette, with appropriate contrast and no visual harshness.
3. Modern style: Mainstream UI frameworks are recommended (such as Ant Design, Material UI, Tailwind CSS, Bootstrap) to improve aesthetics.

### 7.2 Interaction Experience

1. Operational feedback: Button clicks should have feedback (loading states, disabled states), and hover should have style changes.
2. Smooth flow: Page navigation should be clear, with no dead links, allowing users to complete core business operations smoothly.
