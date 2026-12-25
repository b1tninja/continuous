## Behaviour changes

- Windows: when the global folder (`~/.continuous`, or the folder `CONTINUOUS_GLOBAL_DIR` names), or its `sessions`, `logs` or `dev_data` folder, is created, it now gets an access list of its own: only your account, SYSTEM and Administrators, inherited by every file written inside. Before, it took whatever its parent folder granted, which outside the user profile can include every user of the machine. A folder that already exists is not changed.
- Windows: `continuous secrets scan --history` now reports the files that other accounts can reach, read from each file's access list, and names the `icacls` command that closes one. Before, a Windows run reported none.
