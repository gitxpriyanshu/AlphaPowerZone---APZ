from pydantic import BaseModel, Field, field_validator
from typing import List, Tuple, Optional

class FitnessInput(BaseModel):
    # Bounds stop nonsense input (division by zero, negative ages) and keep
    # free-text fields short before they go into the LLM prompt.
    height_cm: float = Field(ge=100, le=250)
    weight_kg: float = Field(ge=25, le=300)
    age: int = Field(ge=13, le=100)
    gender: str = Field(max_length=20)
    goal: str = Field(max_length=40)
    workout_days_per_week: int = Field(ge=1, le=7)
    activity_level: str = Field(max_length=40)
    diet_type: str = Field(max_length=40)
    health_conditions: List[str] = Field(default_factory=list, max_length=15)
    fitness_experience: str = Field(max_length=40)
    preferred_workout_type: str = Field(max_length=40)
    available_equipment: List[str] = Field(default_factory=list, max_length=20)
    workout_time: str = Field(default="Evening", max_length=20)
    workout_specific_time: str = Field(default="18:00", max_length=10)

    @field_validator("health_conditions", "available_equipment")
    @classmethod
    def _short_items(cls, v: List[str]) -> List[str]:
        return [str(x)[:60] for x in v]

class HealthMetrics(BaseModel):
    bmi: float
    bmi_category: str
    bmi_color: str
    bmr: float
    tdee: float
    calories_target: float
    protein_g: float
    carbs_g: float
    fat_g: float
    ideal_weight_range: Tuple[float, float]
    body_fat_estimate: str

class Exercise(BaseModel):
    name: str
    sets: int = 3
    reps: str = "10-12"
    rest: str = "60 sec"
    instructions: str = ""

class DayPlan(BaseModel):
    day: str
    focus: str = "Rest Day"
    exercises: List[Exercise] = []

class WorkoutPlan(BaseModel):
    overview: str = ""
    weekly_schedule: List[DayPlan] = []
    progression_tips: List[str] = []

class Meal(BaseModel):
    meal: str
    time: str = ""
    options: List[str] = []
    calories: int = 0

class DietPlan(BaseModel):
    overview: str = ""
    daily_meals: List[Meal] = []
    foods_to_eat: List[str] = []
    foods_to_avoid: List[str] = []
    hydration_tip: str = ""

class Supplement(BaseModel):
    name: str
    purpose: str = ""
    dosage: str = ""
    timing: str = ""
    priority: str = "recommended"

class FitnessPlan(BaseModel):
    workout_plan: Optional[WorkoutPlan] = WorkoutPlan()
    diet_plan: Optional[DietPlan] = DietPlan()
    supplements: List[Supplement] = []
    lifestyle_tips: List[str] = []
    warnings: List[str] = []

class AnalysisResponse(BaseModel):
    metrics: HealthMetrics
    plan: FitnessPlan
