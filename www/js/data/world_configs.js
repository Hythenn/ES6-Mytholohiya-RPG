/**
 * Static World Configuration Catalogs
 * Layer: data/ (depends only on core/; zero DOM calls)
 *
 * Complete 12-segment 24-hour world_time_cycles ring:
 * DAWN -> SUNRISE -> EARLY_MORNING -> LATE_MORNING -> NOON -> EARLY_AFTERNOON
 * -> LATE_AFTERNOON -> SUNSET -> DUSK -> EVENING -> MIDNIGHT -> WITCHING_HOUR -> DAWN
 */

export const WORLD_TIME_CYCLES_DATA = Object.freeze([
  {
    time_of_day_key: 'DAWN',
    display_name: 'Dawn',
    sort_order: 1,
    next_time_of_day_key: 'SUNRISE',
    time_tags: '["TWILIGHT","EARLY","COOL","TRANSITION"]',
  },
  {
    time_of_day_key: 'SUNRISE',
    display_name: 'Sunrise',
    sort_order: 2,
    next_time_of_day_key: 'EARLY_MORNING',
    time_tags: '["DAY","MORNING","WARM","LIGHT"]',
  },
  {
    time_of_day_key: 'EARLY_MORNING',
    display_name: 'Early Morning',
    sort_order: 3,
    next_time_of_day_key: 'LATE_MORNING',
    time_tags: '["DAY","MORNING","BRIGHT","DEW"]',
  },
  {
    time_of_day_key: 'LATE_MORNING',
    display_name: 'Late Morning',
    sort_order: 4,
    next_time_of_day_key: 'NOON',
    time_tags: '["DAY","MORNING","BRIGHT","WARM"]',
  },
  {
    time_of_day_key: 'NOON',
    display_name: 'Noon',
    sort_order: 5,
    next_time_of_day_key: 'EARLY_AFTERNOON',
    time_tags: '["DAY","PEAK_SUN","BRIGHT","HOT"]',
  },
  {
    time_of_day_key: 'EARLY_AFTERNOON',
    display_name: 'Early Afternoon',
    sort_order: 6,
    next_time_of_day_key: 'LATE_AFTERNOON',
    time_tags: '["DAY","AFTERNOON","WARM","HUMID"]',
  },
  {
    time_of_day_key: 'LATE_AFTERNOON',
    display_name: 'Late Afternoon',
    sort_order: 7,
    next_time_of_day_key: 'SUNSET',
    time_tags: '["DAY","AFTERNOON","GOLDEN","LONG_SHADOWS"]',
  },
  {
    time_of_day_key: 'SUNSET',
    display_name: 'Sunset',
    sort_order: 8,
    next_time_of_day_key: 'DUSK',
    time_tags: '["TWILIGHT","EVENING","AMBER","TRANSITION"]',
  },
  {
    time_of_day_key: 'DUSK',
    display_name: 'Dusk',
    sort_order: 9,
    next_time_of_day_key: 'EVENING',
    time_tags: '["TWILIGHT","EVENING","DIM","SHADOWS"]',
  },
  {
    time_of_day_key: 'EVENING',
    display_name: 'Evening',
    sort_order: 10,
    next_time_of_day_key: 'MIDNIGHT',
    time_tags: '["NIGHT","DARK","LANTERN","SPIRIT_ACTIVE"]',
  },
  {
    time_of_day_key: 'MIDNIGHT',
    display_name: 'Midnight',
    sort_order: 11,
    next_time_of_day_key: 'WITCHING_HOUR',
    time_tags: '["NIGHT","DEEP_DARK","PEAK_SPIRIT","DANGEROUS"]',
  },
  {
    time_of_day_key: 'WITCHING_HOUR',
    display_name: 'Witching Hour',
    sort_order: 12,
    next_time_of_day_key: 'DAWN',
    time_tags: '["NIGHT","PRE_DAWN","DEEP_DARK","EERIE"]',
  },
]);

export const RARE_SNOWY_CHANCE = 0.0002;

export const HIGH_ALTITUDE_INDICATORS = Object.freeze([
  'HIGH_ALTITUDE',
  'HIGHLAND',
  'HIGHLANDS',
  'MOUNTAIN',
  'PEAK',
  'RIDGE',
  'SUMMIT',
  'PLATEAU',
  'CORDILLERA',
  'CLIFF',
]);

export const WORLD_WEATHERS_DATA = Object.freeze([
  {
    weather_key: 'SUNSHINE',
    display_name: 'Sunshine',
    description_text_group_id: 'TXT_WTH_SUNSHINE',
    base_weight: 22,
    sanity_modifier: 0,
    weather_tags: '["CLEAR","BRIGHT","DRY","WARM"]',
  },
  {
    weather_key: 'PARTLY_CLOUDY',
    display_name: 'Partly Cloudy',
    description_text_group_id: 'TXT_WTH_PARTLY_CLOUDY',
    base_weight: 20,
    sanity_modifier: 0,
    weather_tags: '["CLEAR","MILD","CLOUDY"]',
  },
  {
    weather_key: 'CLOUDY',
    display_name: 'Cloudy',
    description_text_group_id: 'TXT_WTH_CLOUDY',
    base_weight: 16,
    sanity_modifier: 0,
    weather_tags: '["CLOUDY","DIFFUSE_LIGHT"]',
  },
  {
    weather_key: 'OVERCAST',
    display_name: 'Overcast',
    description_text_group_id: 'TXT_WTH_OVERCAST',
    base_weight: 14,
    sanity_modifier: -1,
    weather_tags: '["CLOUDY","DIM","HUMID"]',
  },
  {
    weather_key: 'WINDY',
    display_name: 'Windy',
    description_text_group_id: 'TXT_WTH_WINDY',
    base_weight: 10,
    sanity_modifier: 0,
    weather_tags: '["WIND","BREEZE","RUSTLING"]',
  },
  {
    weather_key: 'HUMID_HAZE',
    display_name: 'Humid Haze',
    description_text_group_id: 'TXT_WTH_HUMID_HAZE',
    base_weight: 10,
    sanity_modifier: -1,
    weather_tags: '["HUMID","WARM","HAZE"]',
  },
  {
    weather_key: 'DRIZZLE',
    display_name: 'Drizzle',
    description_text_group_id: 'TXT_WTH_DRIZZLE',
    base_weight: 12,
    sanity_modifier: -1,
    weather_tags: '["WET","RAIN","LIGHT_RAIN"]',
  },
  {
    weather_key: 'RAINING',
    display_name: 'Raining',
    description_text_group_id: 'TXT_WTH_RAINING',
    base_weight: 12,
    sanity_modifier: -1,
    weather_tags: '["WET","RAIN","SLIPPERY"]',
  },
  {
    weather_key: 'HEAVY_DOWNPOUR',
    display_name: 'Heavy Downpour',
    description_text_group_id: 'TXT_WTH_HEAVY_DOWNPOUR',
    base_weight: 7,
    sanity_modifier: -2,
    weather_tags: '["WET","RAIN","HEAVY_RAIN","LOW_VISIBILITY"]',
  },
  {
    weather_key: 'FOGGY',
    display_name: 'Foggy',
    description_text_group_id: 'TXT_WTH_FOGGY',
    base_weight: 9,
    sanity_modifier: -2,
    weather_tags: '["OBSCURED","LOW_VISIBILITY","DAMP","EERIE"]',
  },
  {
    weather_key: 'MISTY',
    display_name: 'Misty',
    description_text_group_id: 'TXT_WTH_MISTY',
    base_weight: 10,
    sanity_modifier: -1,
    weather_tags: '["OBSCURED","DAMP","COOL"]',
  },
  {
    weather_key: 'THUNDERSTORM',
    display_name: 'Thunderstorm',
    description_text_group_id: 'TXT_WTH_THUNDERSTORM',
    base_weight: 6,
    sanity_modifier: -3,
    weather_tags: '["WET","RAIN","STORM","LIGHTNING","LOUD"]',
  },
  {
    weather_key: 'SQUALL',
    display_name: 'Squall',
    description_text_group_id: 'TXT_WTH_SQUALL',
    base_weight: 5,
    sanity_modifier: -2,
    weather_tags: '["WET","WIND","STORM","GUSTS"]',
  },
  {
    weather_key: 'SNOWY',
    display_name: 'Snowy',
    description_text_group_id: 'TXT_WTH_SNOWY',
    base_weight: 0,
    sanity_modifier: -2,
    weather_tags: '["RARE","COLD","FROST","HIGH_ALTITUDE_ONLY","RARE_CHANCE_0.0002"]',
  },
]);

export default {
  WORLD_TIME_CYCLES_DATA,
  WORLD_WEATHERS_DATA,
  RARE_SNOWY_CHANCE,
  HIGH_ALTITUDE_INDICATORS,
};
