# Buy-U FYP recommendation mechanism

## What the implementation does

Buy-U ranks eligible campus listings by category relevance for each verified, active student or staff member. The Home page shows up to 12 cards between the Campus Services and Free Items banners and More Campus Finds. It uses the same listing card and catalogue mapping as Marketplace.

## Inputs and scoring

For member **u** and category **c**:

**score(u, c) = 4 × interest(u, c) + 3 × favourite(u, c) + 2 × recentView(u, c)**

Each term is either zero or one. Every candidate in the category receives the same score.

| Term | Meaning and source |
| --- | --- |
| Interest | The member selected the category in Account. Queries the existing owner-scoped user_category_interests table. |
| Favourite | At least one current eligible listing in the category appears in the member’s favourites. Several favourites in one category still contribute three points. |
| Recent view | At least one currently eligible listing in the category has an existing signed-in listing view in the preceding 30 days. Several views contribute two points total. The existing tracker records at most one row per member, listing and MYT calendar day. |

The upper bound is nine points per category. The implementation does not infer interests from messages, purchases or financial data. It uses no external recommendation service.

## Candidates, ordering and Home placement

The database uses current published Student Business, Pre-loved, Campus Food and paid Service listings with an active category and active student seller. It excludes the viewer’s listings, either direction of a member block, closed storefronts, hidden or inactive listings, and Free Items. Physical items require remaining stock, and a listing with variations requires at least one active variation with unreserved stock. Paused services are excluded. Packaged Food requires the existing acknowledgement, and Pre-order Food must be open with a future cutoff and a collection window.

Sort by relevance descending, then by published timestamp descending (creation timestamp if publication time is missing), then by listing UUID ascending. The database ranks before applying the 12-card limit, so older relevant listings are eligible beyond the general catalogue’s recent-50 query. The application hydrates only the ranked IDs through the existing catalogue mapper and preserves rank order. Checkout remains responsible for checking current purchase eligibility.

Home normally excludes the six listings already shown under Latest on Campus. More Campus Finds excludes recommended IDs. If no other eligible listings exist, Home allows the recommendation section to reuse available cards rather than showing an empty fallback. If all eligible categories score zero, recency determines the recommendations. If there are no eligible listings or recommendation data is unavailable, the section is omitted. Guests and explicit demo mode keep the existing generic Home content.

## Worked examples

- **Electronics** is selected, has two eligible favourites and has five recent eligible views. It scores **4 + 3 + 2 = 9**.
- **Books** is selected and has no favourites. Its only recorded view is 35 days old. It scores **4 + 0 + 0 = 4**.
- **Campus Food** has one eligible favourite and no interest or recent view. It scores **0 + 3 + 0 = 3**. Electronics ranks before Books and Campus Food even if its eligible listings were published earlier.
- If two Electronics listings both score nine, the newer publication wins. Identical publication timestamps are ordered by listing UUID. An out-of-stock Electronics item is excluded at any score.

## Privacy and limitations

The two database functions derive the member from the authenticated session. The recommendation function returns listing IDs only. It does not return the member’s preferences, favourite or view records, or category scores. The Account editor reads only the caller’s rows. Preference updates are atomic and validate IDs against the active marketplace taxonomy. Recommendation responses are rendered for that member’s request.

Category scoring does not distinguish two otherwise eligible listings with differing relevance within the same category. View coverage excludes anonymous and unrecorded visits, depends on the existing tracker, and drops views of currently ineligible listings. Inventory and visibility may change after ranking. The recommender is a discovery feature. It does not reserve stock or revise how listings can be bought.

## Proposed relevance evaluation

For each consenting student or staff participant, capture a fixed candidate snapshot and generate two top-five lists using the same filters and Home exclusions. Compare the weighted rank against a recency-only baseline. Randomize presentation order and have participants judge each item as relevant or not relevant without labelling its method. Record Precision@5, candidate coverage and any ineligible listing shown. Report the numerator and denominator for smaller candidate sets, and split results into new members, members with explicit interests, and members with behavioural history. Use click-through as a secondary observation. Report sample size and cold-start results separately. These evaluation results have yet to be collected.
