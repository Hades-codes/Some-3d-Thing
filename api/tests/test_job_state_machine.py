import pytest
from api.job_state_machine import (
    InvalidStateTransitionError,
    JobStatus,
    assert_valid_transition,
)


def test_happy_path_transitions():
    assert_valid_transition(JobStatus.QUEUED, JobStatus.PROCESSING)
    assert_valid_transition(JobStatus.PROCESSING, JobStatus.DONE)


def test_failure_transitions():
    assert_valid_transition(JobStatus.QUEUED, JobStatus.FAILED)
    assert_valid_transition(JobStatus.PROCESSING, JobStatus.FAILED)


@pytest.mark.parametrize(
    "current,target",
    [
        (JobStatus.QUEUED, JobStatus.DONE),
        (JobStatus.DONE, JobStatus.QUEUED),
        (JobStatus.DONE, JobStatus.PROCESSING),
        (JobStatus.FAILED, JobStatus.PROCESSING),
        (JobStatus.FAILED, JobStatus.DONE),
    ],
)
def test_rejects_illegal_transitions(current: JobStatus, target: JobStatus):
    with pytest.raises(InvalidStateTransitionError):
        assert_valid_transition(current, target)
