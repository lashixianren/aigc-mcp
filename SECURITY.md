# Security

The latest release receives security fixes. Report suspected vulnerabilities using **Security → Report a vulnerability** on the GitHub repository, where private vulnerability reporting is enabled. If that option is unavailable, ask for a private contact channel without posting the vulnerability details.

Include the affected version, the impact, and a minimal description of how to reproduce the issue. Redact API keys, private gateway addresses, signed media URLs, and sensitive prompts. Avoid sharing live credentials, even in private reports.

AIGC Media runs an MCP server on the user's machine. Its settings dashboard binds to the IPv4 loopback interface and uses an expiring link. API keys are stored in a local configuration file with owner-only permissions on POSIX systems. Treat the configuration file, settings links, and signed media URLs as private.
