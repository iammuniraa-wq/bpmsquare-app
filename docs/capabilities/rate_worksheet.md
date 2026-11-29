# rate_worksheet
status: experimental
plain: The rate worksheet. An estimator builds the rate of one tender BOQ line from resources (materials, labour, equipment, subcontract) with an overhead percent, working per one BOQ unit, and then prices the line from it.
rules:
- It exists only inside GCC tender deals and needs that module and the Project Estimator; it opens from a BOQ row.
- A worksheet is saved as a tender estimate with no template, so the bid cost, re-price and the project budget read it like any other estimate.
- Every figure is cost excluding VAT. Markup is not on the worksheet: it is added once, on the BOQ line.
- Saving prices nothing. "Apply to BOQ line" prices the line; a later saved change flags the line until it is applied or re-priced.
- A won, lost or dropped tender cannot be saved or applied.
- The resource library is the Products catalogue; a resource can also be typed. Rows can be copied from another saved worksheet.
- There is no AI suggestion, Excel import or tender-wide resource summary yet.
- The flag is set by a platform admin; a workspace without it sees nothing new.
