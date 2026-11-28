# Security policy

## Reporting a vulnerability

Please do not open a public issue for a security problem. Report it privately, in one of two ways:

- by email to [security@leyyo.dev](mailto:security@leyyo.dev);
- through GitHub's private vulnerability reporting:
  [report a vulnerability in widecolumn-mono](https://github.com/leyyo-dev/widecolumn-mono/security/advisories/new).

You get a first reply within 3 working days. Please include the package and its version, what an
attacker can do, and the steps to reproduce it.

## Supported versions

Every package says in its README and its `keywords` whether it is `stable` or `experimental`.

| Package                | Version                                | Gets fixes                                                        |
| ---------------------- | -------------------------------------- | ----------------------------------------------------------------- |
| stable (1.x and later) | the newest minor of the newest major   | every fix                                                         |
| stable (1.x and later) | the newest minor of the previous major | security fixes only, for 12 months after the next major comes out |
| stable (1.x and later) | any other version                      | none; upgrade to a supported version                              |
| experimental (0.x)     | the newest version                     | every fix                                                         |
| experimental (0.x)     | any other version                      | none; upgrade to the newest version                               |

The packages run on Node.js 24 and later.

The full policy is on the site: [leyyo.dev/support-policy](https://leyyo.dev/support-policy/).

## Supply chain

The npm account that publishes the leyyo packages uses two-factor authentication. npm provenance
(publishing from GitHub Actions) and a CycloneDX SBOM for every package are planned and not yet in
place.
