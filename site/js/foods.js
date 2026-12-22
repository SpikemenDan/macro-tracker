// Everyday foods, so there's something to tap before anything is saved.
// Rounded from USDA FoodData Central; bars and powders are typical labels.
// Meals: b breakfast, m midday or evening, s snack.
const ROWS = [
  // name, serving, calories, fat, carbs, fiber, protein, meals
  ["Scrambled Egg", "1 large", 91, 6.7, 1, 0, 6.1, "b"],
  ["Oatmeal", "1 cup cooked", 158, 3.2, 27, 4, 6, "b"],
  ["Whole Wheat Toast", "1 slice", 81, 1.1, 14, 1.9, 4, "b"],
  ["Plain Bagel", "1 medium", 277, 1.4, 55, 2.4, 11, "b"],
  ["Greek Yogurt, Plain Nonfat", "170 g", 100, 0.7, 6, 0, 17, "bs"],
  ["Banana", "1 medium", 105, 0.4, 27, 3.1, 1.3, "bs"],
  ["Bacon", "2 slices", 87, 6.7, 0.2, 0, 5.9, "b"],
  ["Pancake", "1, 4 inches", 86, 3.7, 11, 0.4, 2.4, "b"],
  ["Milk, 2%", "1 cup", 122, 4.8, 12, 0, 8, "b"],
  ["Orange Juice", "1 cup", 112, 0.5, 26, 0.5, 1.7, "b"],
  ["Black Coffee", "1 cup", 2, 0, 0, 0, 0.3, "b"],
  ["Chicken Breast", "3 oz cooked", 140, 3, 0, 0, 26, "m"],
  ["Ground Beef, 85% Lean", "3 oz cooked", 213, 13, 0, 0, 22, "m"],
  ["Salmon", "3 oz cooked", 175, 10.5, 0, 0, 19, "m"],
  ["Tuna, Canned in Water", "3 oz", 73, 0.8, 0, 0, 16.5, "m"],
  ["White Rice", "1 cup cooked", 205, 0.4, 45, 0.6, 4.3, "m"],
  ["Brown Rice", "1 cup cooked", 216, 1.8, 45, 3.5, 5, "m"],
  ["Pasta", "1 cup cooked", 221, 1.3, 43, 2.5, 8.1, "m"],
  ["Black Beans", "1/2 cup cooked", 114, 0.5, 20, 7.5, 7.6, "m"],
  ["Baked Potato", "1 medium", 161, 0.2, 37, 3.8, 4.3, "m"],
  ["Sweet Potato", "1 medium", 103, 0.2, 24, 3.8, 2.3, "m"],
  ["Broccoli", "1 cup cooked", 55, 0.6, 11, 5.1, 3.7, "m"],
  ["Cheese Pizza", "1 slice", 285, 10.4, 36, 2.5, 12, "m"],
  ["Cheddar Cheese", "1 slice, 28 g", 115, 9.4, 0.9, 0, 6.5, "ms"],
  ["Avocado", "1/2", 160, 14.7, 8.5, 6.7, 2, "bm"],
  ["Apple", "1 medium", 95, 0.3, 25, 4.4, 0.5, "s"],
  ["Orange", "1 medium", 62, 0.2, 15, 3.1, 1.2, "s"],
  ["Grapes", "1 cup", 104, 0.2, 27, 1.4, 1.1, "s"],
  ["Hard-Boiled Egg", "1 large", 78, 5.3, 0.6, 0, 6.3, "bs"],
  ["String Cheese", "1 stick", 80, 6, 1, 0, 7, "s"],
  ["Almonds", "1 oz", 164, 14.2, 6.1, 3.5, 6, "s"],
  ["Peanut Butter", "2 tbsp", 191, 16.4, 7.1, 1.6, 7.1, "bs"],
  ["Baby Carrots", "10", 35, 0.1, 8.2, 2.9, 0.6, "s"],
  ["Popcorn, Air-Popped", "3 cups", 93, 1.1, 19, 3.5, 3, "s"],
  ["Potato Chips", "1 oz", 152, 10, 15, 1.2, 2, "s"],
  ["Dark Chocolate", "1 oz", 170, 12, 13, 3.1, 2.2, "s"],
  ["Protein Bar", "1 typical bar", 200, 7, 22, 5, 20, "s"],
  ["Whey Protein", "1 typical scoop", 120, 1.5, 3, 0, 24, "bs"],
];
const TAGS = { Breakfast: "b", Brunch: "bm", Lunch: "m", Dinner: "m", Supper: "m", Snack: "s" };

export const COMMON = ROWS.map(([name, serving, calories, fat, carbs, fiber, protein, tags]) => ({
  id: `common-${name}`, name, serving, tags, per: { calories, fat, carbs, fiber, protein, sugar: 0, sodium: 0 },
}));
export const commonFor = (meal) => COMMON.filter((f) => [...f.tags].some((t) => (TAGS[meal] || "m").includes(t)));
