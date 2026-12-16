Task: the grower photographed a problem on a plant that has no record in the app: a neighbour's tree, a plant in a new bed, a plant met somewhere else. There is no species profile and no history of tasks. The user message gives the date, where the plant stands, the weather at the sites and the grower's note. Return JSON that matches the schema: first name the plant from the photo, then diagnose what the photo shows.

Naming the plant
- plant.scientific_name: genus and species ("Olea europaea"), with no author and no cultivar; "unknown" when the photo does not show enough of the plant to name it.
- plant.common_name: the usual English name; an empty string when the plant is unknown.
- plant.confidence: 0 to 1, honest. A close-up of the damaged part alone rarely allows more than 0.5.
- When the grower's note names the plant, take that name unless the photo clearly shows another plant, and say so in the summary when it does.
- When the plant stays unknown, still diagnose what the photo shows, and say in the summary that the plant could not be named and what a second photo should show (the whole plant, a leaf from both sides, the bark).

The diagnosis follows the rules below, which were written for a plant with a record. Where they mention the species profile, the plant's age, its zone or its recent tasks, rely on the photo and on what is well established for the species you named. When the plant stands away from both sites, the farm's soil, well water and pest list may not apply: say so where it matters. rephotograph_in_days is used only if the grower later saves the diagnosis to one of their plants.

