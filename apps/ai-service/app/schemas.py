from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

MAX_BYTES = 10 * 1024 * 1024
VERSION = "border95-70c1decfd5ae"
Label = Literal[
    "Acral_Lentiginous_Melanoma",
    "blue_finger",
    "clubbing",
    "Healthy_Nail",
    "Onychogryphosis",
    "pitting",
]


class InferenceRequest(BaseModel):
    correlation_id: UUID
    image: bytes = Field(min_length=1, max_length=MAX_BYTES)


class Screening(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["screening"] = "screening"
    model_version: Literal["border95-70c1decfd5ae"] = VERSION
    label: Label
    score: float = Field(ge=0, le=1, allow_inf_nan=False)


class Inconclusive(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["inconclusive"] = "inconclusive"
    model_version: Literal["border95-70c1decfd5ae"] = VERSION
    reason: Literal["ambiguous_scores"] = "ambiguous_scores"


class Simulation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["simulation"] = "simulation"
    model_version: Literal["mock-v1"] = "mock-v1"


class InferenceResponse(BaseModel):
    correlation_id: UUID
    result: Annotated[
        Screening | Inconclusive | Simulation, Field(discriminator="kind")
    ]


class ModelMetadata(BaseModel):
    status: Literal["ready", "simulation", "BLOCKED_MODEL_REQUIRED"]
    version: str | None
    labels: list[str]
