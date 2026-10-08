# junit-html-report

Turns JUnit 5 XML results into one HTML page:

- **Summary**: a pass/fail verdict, counts of passed, failed and skipped tests, pass rate and duration, plus a strip with one cell per test in execution order. Click a cell to jump to that test.
- **Failed tests** open automatically. Each shows the assertion message, its screenshots (click to enlarge), the stack trace with your own frames highlighted and framework frames dimmed, and stdout/stderr. Unexpected exceptions (`<error>`) are labelled separately from assertion failures.
- **Skipped tests** show why they were skipped, tagged *Disabled*, *Assumption not met* or *Skipped*.
- **Passed tests** are marked green. Tests that passed only after a retry (Surefire `rerunFailingTestsCount`) are tagged *Passed on retry*, and their failed attempts are kept.
- Filter by status, search names and messages, light and dark mode, works on a phone, prints cleanly.

There are no dependencies: Node 16+ and nothing to `npm install`.

## Quick start

```bash
# Maven / Surefire
node bin/junit-report.js target/surefire-reports -s target/screenshots -o target/test-report.html

# Gradle
node bin/junit-report.js build/test-results/test -s build/screenshots -o build/test-report.html

# try it on the bundled example
npm run example        # → example/test-report.html
```

By default the screenshots are embedded in the HTML, so the report is a single file you can attach to a CI build or email. Pass `--no-embed` to copy them into a `screenshots/` folder next to the report instead, which keeps the HTML small for large runs.

## Options

| Option | Meaning |
|---|---|
| `<results...>` | XML files or folders, searched recursively |
| `-o, --output <file>` | Report to write (default `test-report.html`) |
| `-s, --screenshots <dir>` | Folder with screenshots, repeatable |
| `--screenshots-for all\|failed` | Attach screenshots to every test, or only failed ones (default `all`) |
| `--no-embed` | Copy screenshots next to the report instead of embedding them |
| `-t, --title <text>` | Report title |
| `-m, --meta key=value` | Extra detail shown in the header, repeatable: `-m Branch=main -m "Browser=Chrome 129" -m Build=#1432` |
| `--template <file.js>` | Use your own template (see below) |
| `--css <file.css>` | Extra CSS appended to the default styles, e.g. your brand colours |
| `--json <file>` | Also write the parsed results as JSON |
| `--fail-on-failure` | Exit with code 1 when any test failed (exit code 2 = bad input) |

## How screenshots are matched to tests

The tool checks these sources, so you can use whichever your framework already produces:

1. **Attachment marker** in the test's output. This is the Jenkins JUnit-attachments convention:
   `[[ATTACHMENT|/path/to/screenshot.png]]`
2. **Test property** named `screenshot` or `attachment`:
   `<property name="screenshot" value="target/screenshots/LoginTest.png"/>`
3. **Logged path**, for example from `TestReporter.publishEntry("screenshot", path)`, giving a line such as
   `screenshot: target/screenshots/SearchTest/filterByPriceRange.png`
4. **File name** in a `--screenshots` folder:
   `LoginTest_login.png`, `LoginTest.login.png`, `LoginTest-login.png`, `com.acme.LoginTest.login.png`,
   `LoginTest/login.png`, or any of these followed by a suffix such as `_2026-10-07T21-04-12` or `-1`.
   A bare `login.png` is used only when no file names the class.

Paths in the XML often come from the CI machine. If such a path doesn't exist locally, the file is looked up by name in the `--screenshots` folders. If it still isn't found, the report says which file was referenced, so a wrong folder is easy to spot.

### Taking the screenshots: a JUnit 5 extension

This saves a screenshot when a test fails, before `@AfterEach` closes the browser, and names it so all four rules above find it. It looks for a `WebDriver` field on the test class, so existing tests don't need changes.

```java
package com.acme.test;

import org.junit.jupiter.api.extension.ExtensionContext;
import org.junit.jupiter.api.extension.TestExecutionExceptionHandler;
import org.openqa.selenium.OutputType;
import org.openqa.selenium.TakesScreenshot;

import java.lang.reflect.Field;
import java.nio.file.*;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;

public class ScreenshotOnFailureExtension implements TestExecutionExceptionHandler {

    private static final Path DIR = Paths.get(System.getProperty("screenshots.dir", "target/screenshots"));
    private static final DateTimeFormatter STAMP = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH-mm-ss");

    @Override
    public void handleTestExecutionException(ExtensionContext ctx, Throwable failure) throws Throwable {
        try {
            TakesScreenshot driver = findDriver(ctx.getRequiredTestInstance());
            if (driver != null) {
                Files.createDirectories(DIR);
                String name = ctx.getRequiredTestClass().getSimpleName() + "_"
                        + ctx.getRequiredTestMethod().getName() + "_"
                        + LocalDateTime.now().format(STAMP) + ".png";
                Path file = DIR.resolve(name);
                Files.write(file, driver.getScreenshotAs(OutputType.BYTES));
                System.out.println("[[ATTACHMENT|" + file.toAbsolutePath() + "]]");
            }
        } catch (Exception e) {
            System.err.println("Could not take a screenshot: " + e);
        }
        throw failure; // keep the original failure
    }

    private static TakesScreenshot findDriver(Object testInstance) throws IllegalAccessException {
        for (Class<?> c = testInstance.getClass(); c != null; c = c.getSuperclass()) {
            for (Field f : c.getDeclaredFields()) {
                f.setAccessible(true);
                if (f.get(testInstance) instanceof TakesScreenshot ts) return ts;
            }
        }
        return null;
    }
}
```

Register it with `@ExtendWith(ScreenshotOnFailureExtension.class)` on a base test class. To register it for every test, set `junit.jupiter.extensions.autodetection.enabled=true` and list the class in `META-INF/services/org.junit.jupiter.api.extension.Extension`. With Playwright for Java, replace the driver lookup with `page.screenshot(new Page.ScreenshotOptions().setPath(file))`.

**Gradle note:** per-test stdout (needed for rule 1) is written only when you enable it:

```groovy
test {
    useJUnitPlatform()
    reports.junitXml.outputPerTestCase = true
}
```

Without it, the file-name rule (4) still matches the screenshots.

## Using it as a service

`src/server.js` is an HTTP endpoint built on Node's standard library. It does the same job as the Spring variant you considered.

```bash
PORT=8080 node src/server.js

curl -F "results=@target/surefire-reports/TEST-com.acme.LoginTest.xml" \
     -F "results=@target/surefire-reports/TEST-com.acme.CheckoutTest.xml" \
     -F "screenshots=@target/screenshots/LoginTest_login_2026-10-07T21-04-12.png" \
     -F "title=Nightly UI tests" -F "meta=Branch=main" \
     http://localhost:8080/report -o report.html
```

- `POST /report` (multipart) returns the HTML report, with the counts also in the `X-Tests-Total` and `X-Tests-Failed` response headers. A request with no XML gets `400`.
- `GET /` shows an upload form for trying it in a browser. `GET /health` returns `{"status":"UP"}`.
- `MAX_UPLOAD_MB` limits the upload size (default 200).

## Using it from code

```js
const { generateReport } = require('./src');
const { html, model } = generateReport({
  inputs: ['target/surefire-reports'],
  screenshotDirs: ['target/screenshots'],
  title: 'Nightly UI tests',
  meta: { Branch: 'main' },
  output: 'target/test-report.html', // optional; omit to only get the string
});
```

## Custom templates

A template is a module that exports `render(model, options)` and returns the HTML string. Copy `templates/report.js`, together with its `report.css` and `report-client.js`, as a starting point. The model looks like this:

```text
model.totals   { total, passed, failed, skipped, errors, flaky, time, startedAt }
model.suites[] { name, timestamp, hostname, time, stdout, stderr, file, tests[] }
model.tests[]  {
  className, simpleClassName, name, time,
  status:   'passed' | 'failed' | 'skipped',
  failure:  { kind: 'failure' | 'error', type, message, stack } | null,
  skip:     { kind: 'Disabled' | 'Assumption not met' | 'Condition not met' | 'Skipped', reason, details } | null,
  flaky, retries[] { type, message, stack, stdout, stderr },
  stdout, stderr, properties {},
  screenshots[] { name, file, src },   // src = data URI or relative path
  missingScreenshots[]
}
options        { title, meta {}, extraCss }
```

## Supported input

- Maven Surefire and Failsafe (`TEST-*.xml`), including rerun and flaky elements
- Gradle (`build/test-results/**/TEST-*.xml`)
- JUnit Platform Console Launcher legacy XML reporter
- Any file with `<testsuite>` or `<testsuites>` roots in the usual JUnit format

Run the tests with `npm test`.
