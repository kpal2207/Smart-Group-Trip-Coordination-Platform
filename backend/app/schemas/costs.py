from decimal import Decimal
from typing import Annotated

from pydantic import BaseModel, Field, StringConstraints


CurrencyCode = Annotated[str, StringConstraints(pattern=r"^[A-Z]{3}$")]


class SpendingCapInput(BaseModel):
    amount: Decimal = Field(gt=0, max_digits=12, decimal_places=2)


class CategorySpending(BaseModel):
    category: str
    amount: Decimal


class CurrencySpending(BaseModel):
    currency: CurrencyCode
    recorded_total: Decimal
    spending_cap: Decimal | None
    categories: list[CategorySpending]
