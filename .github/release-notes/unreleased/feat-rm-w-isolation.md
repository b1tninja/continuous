## Fixes

- Commands run in a container now mount the workspace in a way that cannot misread a folder name with a colon in it, and a workspace folder that is missing is an error instead of an empty folder the container runtime creates for you.
- On Windows, a command too long to start in WSL or a container (over about 24,000 bytes) is refused up front with a message that says the limit and asks the agent to write the script to a file and run it.
