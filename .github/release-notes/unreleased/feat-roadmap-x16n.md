## Behaviour changes

- Secret scanning now checks the checksum that GitHub tokens (`ghp_`, `gho_`, `ghu_`, `ghs_`) and npm tokens (`npm_`) carry. A value with one of these shapes and a wrong checksum, such as a made-up token in a document or a test, is still reported but with medium confidence, and in text on its way to a model it is reported and left in place instead of being replaced. Saved files still have it replaced, and a value that is one of your own secrets is always replaced.
