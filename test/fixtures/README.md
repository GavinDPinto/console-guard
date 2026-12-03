# Detector fixtures

Trimmed console pages used by the detector tests. Each file starts with comments giving the
page URL (and, for AWS, the `document.cookie` value) that the test should use:

```html
<!-- url: https://us-east-1.console.aws.amazon.com/ec2/home -->
<!-- cookie: aws-userInfo=... -->
```

The markup keeps only what the detectors read (account menus, top bars, essentials panels,
`<title>`, meta tags) plus some surrounding noise. Account IDs, names and emails are fake.

To add a fixture from a real console: open the page, run `copy(document.documentElement.outerHTML)`
in DevTools, paste into a new file, **replace every real account ID, name and email**, delete
unrelated markup, add the `url`/`cookie` comments, and add a test case.
