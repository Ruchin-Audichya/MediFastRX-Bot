# Data sources

Every number MediFast shows comes from one of these files or from a pharmacist's answer. Nothing is estimated or invented.

| File | What | Source | As of | Licence |
|---|---|---|---|---|
| `janaushadhi.json` | 2,445 Jan Aushadhi generic medicines: drug code, generic name, pack size, MRP, group | PMBJP Product MRP list, [janaushadhi.gov.in](https://janaushadhi.gov.in/product-portfolio/product-mrp-list), Department of Pharmaceuticals, Government of India. Imported with `npm run import:janaushadhi` from a CSV copy of the official list. | 2 Nov 2026 | Government of India public information |
| `nppa-ceiling.json` | 840 NPPA ceiling prices (DPCO 2013) per unit, excluding GST | NPPA orders S.O. 1575(E) (NLEM 2022, 767 formulations) and S.O. 1581(E) (NLEM 2015, 138 formulations), effective 1 Apr 2026. The PDF URLs and SHA-256 hashes are in the file. The rows were parsed from those PDFs by [bill-lens](https://github.com/satanrayshe/bill-lens) (MIT licence, © its authors). | 1 Apr 2026 | Government notification; parsing MIT |
| `catalog.src.tsv` | Starter catalog of brands with exact composition, form and ℞ status | Compiled for this project from pack labels; check against the strip before a real pilot | 2026 | Project |
| Kendra locations | Jan Aushadhi Kendras (store code, address, PIN, phone) | Imported live from PMBJP's public website API with `npm run import:kendras` (needs internet). Placed on the map by PIN code, so locations are approximate. | when you import | Government of India public information |
| `demo-pharmacies.json` | Fictional pharmacies for the demo | Made up for the demo; every one is labelled fictional | n/a | Project |

## How the price guide uses them

- **Jan Aushadhi MRP**: the official price of the generic with the same salt and strength. It is shown per pack and per tablet.
- **NPPA ceiling**: the most any shop may charge per unit for that scheduled formulation, plus GST. Only scheduled medicines have one.
- **Pharmacist quotes**: prices that pharmacies typed into MediFast when answering a request for that exact product, in the last 30 days.
- **Savings** are only computed between the numbers above. MediFast never predicts or estimates a price.

Prices change. Update the lists by re-running the importers; a Kendra is the final word on its own price.
