---
name: Bug report
about: Create a report to help us improve
title: ''
labels: bug
assignees: ''

---

**Describe the bug**
A clear and concise description of what the bug is.

**To Reproduce**
Steps to reproduce the behavior.

**Expected behavior**
A clear and concise description of what you expected to happen.

**Please complete the following information about the solution:**
- [ ] Version: [e.g. v7.3.0]. It is at the end of the core CloudFormation stack's description, for example
  "_(SO9674) Video on Demand on AWS ... Version **7.3.0**_", and in `solution-manifest.yaml`.
- [ ] Region: [e.g. us-east-1]
- [ ] Feature level: `DEPLOYMENT_MODE` = `foundation` (level 1) or `full` (level 2+)
- [ ] Feature flags that are on (`PACKAGING_PROFILE`, `CAPTIONS_PROFILE`, `AD_MARKERS_PROFILE`, `PER_FRAME_METRICS`, `THUMBNAILS_PROFILE`), if any
- [ ] Operator CMS add-on deployed? Companion modules (WAF, SSAI) or extensions (`VOD_EXTENSIONS`) in use?
- [ ] Was the solution modified from the version published on this repository?
- [ ] If the answer to the previous question was yes, are the changes available on GitHub?
- [ ] Have you checked your [service quotas](https://docs.aws.amazon.com/general/latest/gr/aws_service_limits.html) for the services this solution uses?
- [ ] Were there any errors in the CloudWatch Logs or on the asset's DynamoDB item (`errorStage`, `errorMessage`)?

**Screenshots**
If applicable, add screenshots to help explain your problem (please **DO NOT include sensitive information**).

**Additional context**
Add any other context about the problem here.
