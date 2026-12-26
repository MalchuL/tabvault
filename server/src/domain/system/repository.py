"""Persistence for server health metadata."""

from datetime import datetime

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from domain.tabs.visibility import visible_tabs
from models import Group, LibraryMetadata, Tab, Tag


class SystemRepository:
    """Read the library identity and counts needed by system health.

    Attributes:
        session (AsyncSession): Request-scoped session used to read or stage rows without committing.
    """

    def __init__(self, session: AsyncSession) -> None:
        """Initialize with a request-scoped session.

        Args:
            session (AsyncSession): Request-scoped asynchronous database session.
        """
        self.session = session

    async def health_summary(self, now: datetime) -> tuple[str, int, int, int]:
        """Read the generation and counts from a single database snapshot.

        Args:
            now (datetime): UTC instant used to decide which tabs are visible.

        Returns:
            tuple[str, int, int, int]: Generation, visible tabs, groups, and tags.

        Raises:
            NoResultFound: The database has no initialized library metadata.
        """
        query = select(
            LibraryMetadata.generation,
            select(func.count(Tab.id)).where(visible_tabs(now)).scalar_subquery(),
            select(func.count(Group.id)).scalar_subquery(),
            select(func.count(Tag.name)).scalar_subquery(),
        ).where(LibraryMetadata.id == 1)
        generation, tabs, groups, tags = (await self.session.execute(query)).one()
        return generation, tabs, groups, tags
